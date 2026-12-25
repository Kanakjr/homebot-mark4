"""The server must at least import: a missing name in a route module takes the whole of HomeBot down."""


def test_the_app_imports_and_serves_its_routes():
    from core.server import app

    paths = set(app.openapi()["paths"])
    assert {"/api/chat", "/api/assistant/tools", "/api/media/downloads"} <= paths
