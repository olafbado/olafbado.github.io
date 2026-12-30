const isBlank = node => node.type === "text" && !node.value.trim();

/** The only child of a paragraph, ignoring whitespace, if it is a `tagName`. */
const onlyChild = (node, tagName) => {
  if (node?.type !== "element" || node.tagName !== "p") return;
  const children = node.children.filter(child => !isBlank(child));
  if (children.length === 1 && children[0].tagName === tagName)
    return children[0];
};

/**
 * Rehype plugin that turns an image followed by a paragraph written fully in
 * italics into a `figure` with a `figcaption`:
 *
 *     ![Alt text](./img/diagram.png)
 *
 *     _Diagram 1: the system._
 *
 * Images without such a paragraph, and paragraphs that are only partly in
 * italics, are left as they are.
 */
export const rehypeImageCaption = () => tree => {
  const visit = node => {
    if (!node.children) return;

    const children = [];
    for (let i = 0; i < node.children.length; i++) {
      const child = node.children[i];
      const image = onlyChild(child, "img");
      let next = i + 1;
      while (node.children[next] && isBlank(node.children[next])) next++;
      const caption = image && onlyChild(node.children[next], "em");

      if (caption) {
        children.push({
          type: "element",
          tagName: "figure",
          properties: {},
          children: [
            image,
            {
              type: "element",
              tagName: "figcaption",
              properties: {},
              children: caption.children,
            },
          ],
        });
        i = next;
      } else {
        visit(child);
        children.push(child);
      }
    }
    node.children = children;
  };

  visit(tree);
};
