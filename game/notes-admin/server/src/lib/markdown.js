const marked = require("marked");
const sanitizeHtml = require("sanitize-html");

marked.setOptions({ breaks: true, gfm: true });

function renderMarkdown(content) {
  const raw = marked.parse(content || "");
  return sanitizeHtml(raw, {
    allowedTags: sanitizeHtml.defaults.allowedTags.concat([
      "img", "h1", "h2", "del", "ins", "figure", "figcaption",
    ]),
    allowedAttributes: {
      a: ["href", "title", "target", "rel"],
      img: ["src", "alt", "title"],
      code: ["class"],
    },
    allowedSchemes: ["http", "https", "mailto"],
    transformTags: {
      a: sanitizeHtml.simpleTransform("a", { rel: "noopener noreferrer" }),
    },
  });
}

module.exports = { renderMarkdown };
