import { ApiError, openSession } from "./api.js";

const staleAfterMs = 5000;
const retryMs = 3000;
const firstRetryMs = 400;

// Keeps one live connection while the page is visible. Closing it when the page is hidden
// lets the PC stop reading its sensors.
export function createStream({ onLayout, onTick, onState, onSignedOut }) {
  let source = null;
  let history = {};
  let layout = null;
  let staleTimer = 0;
  let retryTimer = 0;
  let isWanted = false;

  function close() {
    source?.close();
    source = null;
    clearTimeout(staleTimer);
    clearTimeout(retryTimer);
  }

  function scheduleRetry() {
    close();
    onState("offline");
    retryTimer = setTimeout(verifyAndOpen, retryMs);
  }

  // A cut can be momentary: the PC is only reported as missing when it does not answer either.
  function reconnect() {
    close();
    onState("connecting");
    retryTimer = setTimeout(verifyAndOpen, firstRetryMs);
  }

  async function verifyAndOpen() {
    if (!isWanted || document.hidden) return;
    try {
      await openSession();
      if (isWanted && !document.hidden) open();
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        stop();
        onSignedOut();
      } else {
        scheduleRetry();
      }
    }
  }

  function watchForSilence() {
    clearTimeout(staleTimer);
    staleTimer = setTimeout(scheduleRetry, layout ? staleAfterMs : staleAfterMs * 4);
  }

  function open() {
    close();
    layout = null;
    source = new EventSource("/api/stream");
    watchForSilence();
    source.addEventListener("history", (event) => { history = JSON.parse(event.data); });
    source.addEventListener("layout", (event) => {
      layout = JSON.parse(event.data);
      onLayout(layout, history);
    });
    source.addEventListener("tick", (event) => {
      if (!layout) return;
      watchForSilence();
      onState("live");
      onTick(JSON.parse(event.data));
    });
    source.addEventListener("error", reconnect);
  }

  function start() {
    isWanted = true;
    onState("connecting");
    open();
  }

  function stop() {
    isWanted = false;
    close();
  }

  document.addEventListener("visibilitychange", () => {
    if (!isWanted) return;
    if (document.hidden) {
      close();
    } else {
      onState("connecting");
      verifyAndOpen();
    }
  });

  return { start, stop };
}
