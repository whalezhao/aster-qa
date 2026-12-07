import yaml

from app.openapi_import import (
    add_capture,
    apply_bindings,
    binding_targets,
    parse_spec,
    response_fields,
)


SPEC = """
openapi: 3.0.0
info:
  title: Demo API
  version: 1.0.0
paths:
  /api/users/{userId}:
    get:
      tags: [用户]
      operationId: getUser
      parameters:
        - in: path
          name: userId
          required: true
          schema: { type: string }
        - in: query
          name: verbose
          schema: { type: boolean, default: false }
        - in: header
          name: X-Token
          schema: { type: string, example: abc }
      responses:
        "200":
          description: ok
          content:
            application/json:
              schema:
                type: object
                properties:
                  data:
                    type: object
                    properties:
                      id: { type: integer }
                      name: { type: string }
  /api/orders:
    post:
      tags: [订单]
      operationId: createOrder
      requestBody:
        content:
          application/json:
            schema:
              type: object
              properties:
                userId: { type: string }
                amount: { type: integer, example: 100 }
      responses:
        "201":
          description: created
"""


def test_parse_openapi_operations():
    spec = parse_spec(SPEC)
    assert spec.title == "Demo API"
    assert [item.id for item in spec.operations] == ["getUser", "createOrder"]
    user_op = spec.operations[0]
    assert user_op.feature == "用户"
    assert "method: GET" in user_op.yaml_text
    assert "/api/users/{userId}" in user_op.yaml_text
    assert "verbose" in user_op.yaml_text
    assert "X-Token" in user_op.yaml_text


def test_binding_targets_and_apply():
    spec = parse_spec(SPEC)
    op = spec.operations[0]
    targets = binding_targets(op.yaml_text)
    assert {item["target"] for item in targets} >= {
        "path.userId",
        "query.verbose",
        "header.X-Token",
    }
    updated = apply_bindings(
        op.yaml_text,
        [
            {"step": 0, "target": "path.userId", "source": "USER_ID"},
            {
                "step": 0,
                "target": "header.X-Token",
                "source": "TOKEN",
                "prefix": "Bearer ",
            },
        ],
    )
    doc = yaml.safe_load(updated)
    request = doc["cases"][0]["steps"][0]["apiRequest"]
    assert request["bindings"][0]["source"] == "USER_ID"
    assert request["bindings"][1]["prefix"] == "Bearer "


def test_parse_rejects_non_openapi():
    try:
        parse_spec("hello: world")
    except ValueError as exc:
        assert "paths" in str(exc)
    else:
        raise AssertionError("expected ValueError")

def test_response_fields_and_capture():
    spec = parse_spec(SPEC)
    op = spec.operations[0]
    fields = response_fields(op.response_schema)
    assert {item["path"] for item in fields} == {"$.data.id", "$.data.name"}
    updated = add_capture(op.yaml_text, 0, "USER_ID", "$.data.id")
    assert 'USER_ID: $.data.id' in updated


def test_negative_case_removes_required_body_field():
    spec = parse_spec(
        """
openapi: 3.0.0
info: { title: Neg, version: 1.0.0 }
paths:
  /api/orders:
    post:
      requestBody:
        content:
          application/json:
            schema:
              type: object
              required: [name]
              properties:
                name: { type: string }
      responses:
        "200": { description: ok }
"""
    )
    op = spec.operations[0]
    assert op.negative_yaml
    request = yaml.safe_load(op.negative_yaml)["cases"][0]["steps"][0]["apiRequest"]
    assert "name" not in request["json"]
    assert request["expect"]["status"] == [400, 422]
