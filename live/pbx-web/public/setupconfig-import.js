const decodeXml = value => String(value ?? "")
  .replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&quot;", '"')
  .replaceAll("&apos;", "'").replaceAll("&amp;", "&");

const stripComments = xml => String(xml).replace(/<!--[\s\S]*?-->/g, "");
const block = (xml, tag) => xml.match(new RegExp(`<(?:[\\w.-]+:)?${tag}\\b[^>]*>([\\s\\S]*?)<\\/(?:[\\w.-]+:)?${tag}>`, "i"))?.[1] ?? "";
const value = (xml, tag) => decodeXml(block(xml, tag).replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1").trim());

export function parseSetupConfigXml(xml) {
  const clean = stripComments(xml);
  if (!/<(?:[\w.-]+:)?SetupConfig\b/i.test(clean)) throw new Error("This is not a 3CX SetupConfig XML file.");
  const tcxinit = block(clean, "tcxinit");
  if (!tcxinit) throw new Error("The file does not contain a tcxinit section.");
  const options = {};
  for (const match of tcxinit.matchAll(/<(?:[\w.-]+:)?option\b[^>]*>([\s\S]*?)<\/(?:[\w.-]+:)?option>/gi)) {
    const code = value(match[1], "code");
    const answer = value(match[1], "answer");
    if (code) options[code] = answer;
  }
  const firstExtension = block(block(clean, "extensions"), "extension");
  const codecsBlock = block(firstExtension, "Codecs");
  const extensionCodecPriority = [...codecsBlock.matchAll(/<(?:[\w.-]+:)?codec\b[^>]*>([\s\S]*?)<\/(?:[\w.-]+:)?codec>/gi)].map(match => decodeXml(match[1].trim())).filter(Boolean);
  return {options, extensionCodecPriority};
}
