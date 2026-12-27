#!/usr/bin/env python3
"""Descarga precios On Demand regionales sin dependencias externas.

Usa AWS CLI y el perfil local. No consulta credenciales ni escribe secretos.
"""
import argparse
import datetime as dt
import json
import os
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
REGIONS = {
    "sa-west-1": {
        "label": "Chile",
        "location": "South America (Chile)",
        "api_usagetype": "SAW1-ApiGatewayRequest",
        "egress_usagetype": "SAW1-DataTransfer-Out-Bytes",
        "ddb_read_usagetype": "SAW1-ReadRequestUnits",
        "ddb_write_usagetype": "SAW1-WriteRequestUnits",
    },
    "us-east-1": {
        "label": "Virginia",
        "location": "US East (N. Virginia)",
        "api_usagetype": "USE1-ApiGatewayRequest",
        "egress_usagetype": "DataTransfer-Out-Bytes",
        "ddb_read_usagetype": "ReadRequestUnits",
        "ddb_write_usagetype": "WriteRequestUnits",
    },
}


def get_products(service, filters, profile):
    token = None
    while True:
        command = [
            "aws", "pricing", "get-products",
            "--service-code", service,
            "--region", "us-east-1",
            "--profile", profile,
            "--output", "json",
            "--no-cli-pager",
            "--filters", *filters,
        ]
        if token:
            command.extend(["--next-token", token])
        raw = subprocess.check_output(
            command,
            env={**os.environ, "AWS_PAGER": ""},
            text=True,
        )
        page = json.loads(raw)
        for item in page.get("PriceList", []):
            yield json.loads(item)
        token = page.get("NextToken")
        if not token:
            break


def dimensions(product):
    result = []
    for term in product.get("terms", {}).get("OnDemand", {}).values():
        for dimension in term.get("priceDimensions", {}).values():
            result.append(dimension)
    return result


def first_tier(product):
    candidates = [
        dimension for dimension in dimensions(product)
        if float(dimension.get("beginRange", "-1")) == 0
    ]
    if not candidates:
        raise RuntimeError(f"No se encontró el primer tramo para SKU {product['product']['sku']}")
    dimension = sorted(candidates, key=lambda item: float(item["endRange"]))[0]
    return {
        "usd": float(dimension["pricePerUnit"]["USD"]),
        "unit": dimension["unit"],
        "description": dimension["description"],
        "beginRange": dimension["beginRange"],
        "endRange": dimension["endRange"],
        "rateCode": dimension["rateCode"],
    }


def one_product(service, filters, profile):
    products = list(get_products(service, filters, profile))
    if not products:
        raise RuntimeError(f"Sin precios para {service}: {filters}")
    return products[0]


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--profile", default=os.environ.get("AWS_PROFILE", "hvillavicencio"))
    parser.add_argument("--output", default="data/pricing.json")
    args = parser.parse_args()

    output = {
        "schemaVersion": 1,
        "retrievedAt": dt.datetime.now(dt.timezone.utc).isoformat(),
        "currency": "USD",
        "source": {
            "name": "AWS Price List Query API",
            "endpoint": "https://api.pricing.us-east-1.amazonaws.com",
            "lambdaPricing": "https://aws.amazon.com/lambda/pricing/",
            "apiGatewayPricing": "https://aws.amazon.com/api-gateway/pricing/",
            "dataTransferPricing": "https://aws.amazon.com/ec2/pricing/on-demand/#Data_Transfer",
        },
        "assumptions": [
            "Precios On Demand del primer tramo, sin free tier, Savings Plans ni compromisos.",
            "Lambda ARM64, medido en GB-segundo.",
            "API Gateway REST API regional, no HTTP API.",
            "Transferencia a Internet del primer tramo de 10 TB; no se descuenta la franquicia global.",
            "DynamoDB On-Demand: una unidad de lectura y una de escritura por transacción del escenario B.",
            "No incluye almacenamiento ni backups de DynamoDB, CloudWatch Logs, Amplify, soporte, NAT Gateway ni otros servicios.",
            "El costo real depende del volumen, los tramos alcanzados y la arquitectura de cada carga."
        ],
        "regions": {},
    }

    for region, metadata in REGIONS.items():
        lambda_duration = one_product(
            "AWSLambda",
            [
                f"Type=TERM_MATCH,Field=regionCode,Value={region}",
                "Type=TERM_MATCH,Field=group,Value=AWS-Lambda-Duration-ARM",
            ],
            args.profile,
        )
        lambda_requests = one_product(
            "AWSLambda",
            [
                f"Type=TERM_MATCH,Field=regionCode,Value={region}",
                "Type=TERM_MATCH,Field=group,Value=AWS-Lambda-Requests-ARM",
            ],
            args.profile,
        )
        api_requests = one_product(
            "AmazonApiGateway",
            [
                f"Type=TERM_MATCH,Field=regionCode,Value={region}",
                f"Type=TERM_MATCH,Field=usagetype,Value={metadata['api_usagetype']}",
            ],
            args.profile,
        )
        egress = one_product(
            "AWSDataTransfer",
            [
                f"Type=TERM_MATCH,Field=fromRegionCode,Value={region}",
                f"Type=TERM_MATCH,Field=usagetype,Value={metadata['egress_usagetype']}",
                "Type=TERM_MATCH,Field=transferType,Value=AWS Outbound",
            ],
            args.profile,
        )
        ddb_read = one_product(
            "AmazonDynamoDB",
            [
                f"Type=TERM_MATCH,Field=regionCode,Value={region}",
                f"Type=TERM_MATCH,Field=usagetype,Value={metadata['ddb_read_usagetype']}",
            ],
            args.profile,
        )
        ddb_write = one_product(
            "AmazonDynamoDB",
            [
                f"Type=TERM_MATCH,Field=regionCode,Value={region}",
                f"Type=TERM_MATCH,Field=usagetype,Value={metadata['ddb_write_usagetype']}",
            ],
            args.profile,
        )

        output["regions"][region] = {
            "label": metadata["label"],
            "lambda": {
                "architecture": "arm64",
                "duration": first_tier(lambda_duration),
                "requests": first_tier(lambda_requests),
            },
            "apiGateway": {
                "type": "REST API regional",
                "requests": first_tier(api_requests),
            },
            "dataTransfer": {
                "internet": first_tier(egress),
            },
            "dynamoDB": {
                "billingMode": "PAY_PER_REQUEST",
                "readRequestUnit": first_tier(ddb_read),
                "writeRequestUnit": first_tier(ddb_write),
            },
        }

    output_path = ROOT / args.output
    output_path.parent.mkdir(parents=True, exist_ok=True)
    output_path.write_text(json.dumps(output, indent=2, ensure_ascii=False) + "\n")

    web_path = ROOT / "web/public/data/pricing.json"
    web_path.parent.mkdir(parents=True, exist_ok=True)
    web_path.write_text(json.dumps(output, indent=2, ensure_ascii=False) + "\n")

    for region, values in output["regions"].items():
        print(
            f"{region}: Lambda {values['lambda']['duration']['usd']} USD/GB-s, "
            f"API {values['apiGateway']['requests']['usd']} USD/solicitud, "
            f"egreso {values['dataTransfer']['internet']['usd']} USD/GB, "
            f"DynamoDB {values['dynamoDB']['readRequestUnit']['usd']} USD/RRU"
        )
    print(f"Archivo: {output_path.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
