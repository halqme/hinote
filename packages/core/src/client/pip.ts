// The Document Picture-in-Picture API: Chrome and Edge, not Safari or Firefox.
type PictureInPicture = {
  requestWindow(options: { width: number; height: number }): Promise<Window>;
};

export function pictureInPicture(): PictureInPicture | undefined {
  const api: unknown = Reflect.get(globalThis, "documentPictureInPicture");
  if (typeof api !== "object" || api === null) return undefined;
  const requestWindow: unknown = Reflect.get(api, "requestWindow");
  if (typeof requestWindow !== "function") return undefined;
  return {
    requestWindow: async (options) => {
      const opened: unknown = await Reflect.apply(requestWindow, api, [
        options,
      ]);
      if (!isWindow(opened))
        throw new TypeError("Picture-in-picture gave no window");
      return opened;
    },
  };
}

// The window is another realm's, so `instanceof Window` would say no.
function isWindow(value: unknown): value is Window {
  return (
    typeof value === "object" &&
    value !== null &&
    "document" in value &&
    typeof Reflect.get(value, "addEventListener") === "function"
  );
}

export type Floating = { window: Window; close(): void };

// Moves `elements` into a new picture-in-picture window, styled as this page,
// and back to where they were when it closes. Moved, not copied, so what runs
// on the slide keeps running.
export async function float(
  api: PictureInPicture,
  elements: readonly HTMLElement[],
  size: { width: number; height: number },
  closed: () => void,
): Promise<Floating> {
  const pip = await api.requestWindow(size);
  const doc = pip.document;
  for (const { name, value } of document.documentElement.attributes)
    doc.documentElement.setAttribute(name, value);
  doc.documentElement.setAttribute("data-hinote-pip", "");
  for (const node of document.head.querySelectorAll(
    'style, link[rel="stylesheet"]',
  )) {
    const copy = node.cloneNode(true);
    if (copy instanceof HTMLLinkElement && node instanceof HTMLLinkElement)
      copy.href = node.href;
    doc.head.append(copy);
  }
  const marks = elements.map((el) => {
    const mark = document.createComment("");
    el.before(mark);
    doc.body.append(el);
    return { mark, el };
  });
  let back = false;
  const restore = () => {
    if (back) return;
    back = true;
    for (const { mark, el } of marks) mark.replaceWith(el);
    closed();
  };
  pip.addEventListener("pagehide", restore);
  return {
    window: pip,
    close: () => {
      restore();
      pip.close();
    },
  };
}
