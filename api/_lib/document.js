// Changing what index.html says about itself: its title and the tags that link previews and
// search engines read. Everything that goes in is escaped here.

const ENTITIES = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
export const escapeHtml = (text) => String(text ?? "").replace(/[&<>"']/g, (c) => ENTITIES[c]);

/** JSON that can sit inside a <script>: nothing in it can end the tag. */
export const scriptJson = (value) =>
  JSON.stringify(value).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");

export const oneLine = (text, max) => {
  const line = String(text ?? "").replace(/\s+/g, " ").trim();
  return line.length <= max ? line : `${line.slice(0, max - 1).trimEnd()}…`;
};

/** Which language to speak to people about something with this name. */
export const languageOf = (text) => (/[\u0600-\u06FF]/.test(text) ? "ar" : "en");

// Every replacement goes in through a function: a "$&" in a business's own text is only text.
export function meta(html, kind, name, content) {
  const tag = new RegExp(`[ \\t]*<meta\\s+${kind}="${name}"\\s+content="[^"]*"\\s*/?>\\n?`);
  if (content === null) return html.replace(tag, "");
  const line = `    <meta ${kind}="${name}" content="${escapeHtml(content)}" />\n`;
  return tag.test(html) ? html.replace(tag, () => line) : html.replace(/[ \t]*<\/head>/, () => `${line}  </head>`);
}
export const title = (html, text) => html.replace(/<title>[\s\S]*?<\/title>/, () => `<title>${escapeHtml(text)}</title>`);
export const inHead = (html, line) => html.replace(/[ \t]*<\/head>/, () => `    ${line}\n  </head>`);
export const inBody = (html, block) => html.replace(/[ \t]*<\/body>/, () => `    ${block}\n  </body>`);

/** Without MTDRB's own structured data, which says nothing about this business. */
export const withoutOwn = (html) => html.replace(/[ \t]*<script type="application\/ld\+json">[\s\S]*?<\/script>\n?/g, "");

/** The address of a photo in the public bucket, from its path there. */
export const photoAddress = (photos, path) => (path ? `${photos}/${path.split("/").map(encodeURIComponent).join("/")}` : null);

/** What the card of a link says, in every tag that anybody reads it from. `image` null leaves none. */
export function card(html, { heading, about, address, image, alt, wide, listed }) {
  let out = title(html, heading);
  out = meta(out, "name", "description", about);
  out = meta(out, "name", "robots", listed ? "index, follow" : "noindex, nofollow");
  out = meta(out, "property", "og:type", "website");
  out = meta(out, "property", "og:site_name", "MTDRB");
  out = meta(out, "property", "og:url", address);
  out = meta(out, "property", "og:title", heading);
  out = meta(out, "property", "og:description", about);
  out = meta(out, "property", "og:image", image);
  out = meta(out, "property", "og:image:alt", image && alt);
  out = meta(out, "name", "twitter:card", image && wide ? "summary_large_image" : "summary");
  out = meta(out, "name", "twitter:title", heading);
  out = meta(out, "name", "twitter:description", about);
  out = meta(out, "name", "twitter:image", image);
  return meta(out, "name", "twitter:image:alt", image && alt);
}

/** Safari's own bar that opens the page in MTDRB Go, or shows it in the App Store, once the app is there. */
export const appBanner = (html, appId, path) =>
  appId ? meta(html, "name", "apple-itunes-app", `app-id=${appId}, app-argument=mtdrbgo://${path}`) : html;
