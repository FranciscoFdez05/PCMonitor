const wideLayout = matchMedia("(min-width: 900px), (orientation: landscape) and (min-width: 660px)");
const dragThreshold = 5;

// Three resting heights: only the status, half the screen, or almost everything.
export function createSheet({ sheet, header, handle, onResize }) {
  let position = "half";
  let drag = null;

  const heights = () => ({
    peek: header.offsetHeight + document.querySelector("#navBar").offsetHeight + 34,
    half: Math.round(innerHeight * 0.56),
    full: Math.round(innerHeight * 0.88)
  });

  const setHeight = (pixels) => document.documentElement.style.setProperty("--sheetHeight", `${pixels}px`);

  function moveTo(nextPosition) {
    position = nextPosition;
    setHeight(heights()[position]);
    handle.setAttribute("aria-expanded", String(position === "full"));
    onResize();
  }

  function endDrag(event) {
    if (!drag) return;
    const { hasMoved, speed, startHeight } = drag;
    drag = null;
    sheet.classList.remove("isDragging");
    if (!hasMoved) {
      if (event.type === "pointerup") moveTo(position === "half" ? "full" : "half");
      return;
    }
    const height = sheet.offsetHeight;
    // A quick flick goes one step further than where the finger let go.
    const target = height + speed * 160;
    const options = Object.entries(heights());
    options.sort((left, right) => Math.abs(left[1] - target) - Math.abs(right[1] - target));
    moveTo(startHeight === height ? position : options[0][0]);
  }

  header.addEventListener("pointerdown", (event) => {
    if (wideLayout.matches || event.button !== 0) return;
    header.setPointerCapture(event.pointerId);
    drag = { startY: event.clientY, startHeight: sheet.offsetHeight, lastY: event.clientY, lastTime: event.timeStamp, speed: 0, hasMoved: false };
  });
  header.addEventListener("pointermove", (event) => {
    if (!drag) return;
    const distance = drag.startY - event.clientY;
    if (!drag.hasMoved && Math.abs(distance) < dragThreshold) return;
    drag.hasMoved = true;
    sheet.classList.add("isDragging");
    const elapsed = Math.max(1, event.timeStamp - drag.lastTime);
    drag.speed = (drag.lastY - event.clientY) / elapsed;
    drag.lastY = event.clientY;
    drag.lastTime = event.timeStamp;
    const { peek, full } = heights();
    setHeight(Math.min(full, Math.max(peek, drag.startHeight + distance)));
    onResize();
  });
  header.addEventListener("pointerup", endDrag);
  header.addEventListener("pointercancel", endDrag);
  // Pointer taps are handled above; this is the keyboard and VoiceOver path.
  handle.addEventListener("click", (event) => {
    if (event.detail === 0) moveTo(position === "full" ? "half" : "full");
  });
  sheet.addEventListener("transitionend", onResize);
  addEventListener("resize", () => moveTo(position));

  return { moveTo, get position() { return position; }, get isWide() { return wideLayout.matches; } };
}
