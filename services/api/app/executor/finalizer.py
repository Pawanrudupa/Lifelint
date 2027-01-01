"""Background send finalizer running inside the FastAPI lifespan using system_clock."""

from __future__ import annotations

import asyncio
import contextlib
import logging
from pathlib import Path

from app.clock import Clock, get_system_clock
from app.executor.settle import finalize_due_sends

logger = logging.getLogger(__name__)


class BackgroundSendFinalizer:
    """Supervised asyncio task that finalizes or expires due sends without page polling."""

    def __init__(
        self,
        *,
        workspace_db: Path,
        lifelint_db: Path,
        poll_interval_seconds: float = 1.0,
        late_tolerance_seconds: int = 300,
        app_mode: str = "sandbox",
        clock: Clock | None = None,
    ) -> None:
        self._workspace_db = workspace_db
        self._lifelint_db = lifelint_db
        self._poll_interval_seconds = max(0.05, poll_interval_seconds)
        self._late_tolerance_seconds = max(0, late_tolerance_seconds)
        self._app_mode = app_mode
        self._clock = clock
        self._stop_event = asyncio.Event()
        self._task: asyncio.Task[None] | None = None

    def start(self) -> None:
        """Start the background polling task if not already running."""
        if self._task is not None and not self._task.done():
            return
        self._stop_event = asyncio.Event()
        self._task = asyncio.create_task(self._run_loop(), name="lifelint-send-finalizer")

    async def stop(self) -> None:
        """Signal shutdown and wait cleanly for the polling task to exit."""
        self._stop_event.set()
        task = self._task
        if task is None:
            return
        task.cancel()
        with contextlib.suppress(asyncio.CancelledError):
            await task
        self._task = None

    async def _run_loop(self) -> None:
        while not self._stop_event.is_set():
            try:
                if self._workspace_db.exists() and self._lifelint_db.exists():
                    active_clock = self._clock if self._clock is not None else get_system_clock()
                    await asyncio.to_thread(
                        finalize_due_sends,
                        self._workspace_db,
                        self._lifelint_db,
                        current_time_iso=active_clock.now_utc_iso(),
                        settle_clock=active_clock,
                        late_tolerance_seconds=self._late_tolerance_seconds,
                        app_mode=self._app_mode,
                    )
            except asyncio.CancelledError:
                raise
            except Exception as exc:  # pragma: no cover - defensive loop guard
                logger.warning(
                    "Background send finalizer tick failed",
                    extra={
                        "event": "settle.finalizer_error",
                        "context": {"error_type": type(exc).__name__},
                    },
                )

            with contextlib.suppress(TimeoutError):
                await asyncio.wait_for(
                    self._stop_event.wait(),
                    timeout=self._poll_interval_seconds,
                )
