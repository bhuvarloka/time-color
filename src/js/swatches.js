// Renders a list of colors as equal-width swatch divs inside a row element.
// Shared by the realtime view (main.js) and the replay layer (replay.js).

export function renderSwatches(row, colors) {
  // Rebuild divs only on count change; otherwise just recolor existing ones.
  if (colors.length !== row.childElementCount) {
    row.replaceChildren();
    for (let i = 0; i < colors.length; i++) {
      const div = document.createElement("div");
      div.className = "swatch";
      row.appendChild(div);
    }
  }

  const children = row.children;
  for (let i = 0; i < colors.length; i++) {
    children[i].style.backgroundColor = colors[i].css;
  }
}
