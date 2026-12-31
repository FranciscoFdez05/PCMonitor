const svgNamespace = "http://www.w3.org/2000/svg";

function append(node, children) {
  for (const child of children.flat()) {
    if (child !== null && child !== undefined && child !== false) node.append(child);
  }
  return node;
}

// Text always goes in as text nodes, so sensor names can never become markup.
export function create(tag, attributes = {}, ...children) {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) {
    if (name === "className") node.className = value;
    else if (name.startsWith("on")) node.addEventListener(name.slice(2).toLowerCase(), value);
    else if (value !== null && value !== undefined) node.setAttribute(name, value);
  }
  return append(node, children);
}

export function createSvg(tag, attributes = {}, ...children) {
  const node = document.createElementNS(svgNamespace, tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
  return append(node, children);
}

export const icon = (name) => createSvg("svg", { class: "icon", "aria-hidden": "true" }, createSvg("use", { href: `#icon-${name}` }));

export function setText(node, text) {
  if (node.textContent !== text) node.textContent = text;
}
