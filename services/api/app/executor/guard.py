"""Write-guard capability token owned exclusively by the executor package.

Only modules inside app.executor may obtain a write token to invoke MCP write
tools through McpGateway. McpGateway only imports verify_write_token.
"""

from __future__ import annotations

_GUARD_SECRET = object()


class ExecutorWriteToken:
    """Opaque unforgeable write token minted only inside app.executor."""

    __slots__ = ("_secret", "purpose")

    def __init__(self, secret: object, purpose: str) -> None:
        if secret is not _GUARD_SECRET:
            raise PermissionError("ExecutorWriteToken can only be minted inside app.executor")
        self._secret = secret
        self.purpose = purpose

    def is_valid(self, secret: object) -> bool:
        return self._secret is secret


def issue_write_token(purpose: str = "saga_executor") -> ExecutorWriteToken:
    """Mint an ExecutorWriteToken. Must only be called from executor code."""
    return ExecutorWriteToken(_GUARD_SECRET, purpose=purpose)


def verify_write_token(token: object) -> bool:
    """Verify that token is an authentic ExecutorWriteToken."""
    return isinstance(token, ExecutorWriteToken) and token.is_valid(_GUARD_SECRET)
