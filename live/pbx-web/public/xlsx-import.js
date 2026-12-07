const decodeXml = value => String(value ?? "")
  .replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&quot;", '"')
  .replaceAll("&apos;", "'").replaceAll("&amp;", "&");

const attr = (xml, name) => {
  const match = xml.match(new RegExp(`(?:^|\\s)${name}="([^"]*)"`));
  return match ? decodeXml(match[1]) : "";
};

const columnIndex = reference => {
  const letters = String(reference).match(/^[A-Z]+/i)?.[0]?.toUpperCase() || "A";
  return [...letters].reduce((total, char) => total * 26 + char.charCodeAt(0) - 64, 0) - 1;
};

const normalHeader = value => String(value ?? "").trim().toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

export function rowsToExtensions(rows) {
  const headerIndex = rows.findIndex(row => row.some(cell => normalHeader(cell) === "extension"));
  if (headerIndex < 0) throw new Error("Could not find the Extension column. Use the supplied customer workbook without changing its headings.");
  const headers = rows[headerIndex].map(normalHeader);
  const required = ["extension","first name","last name","email","mobile","outbound caller id","permission role","record calls"];
  const missing = required.filter(name => !headers.includes(name));
  if (missing.length) throw new Error(`Missing column${missing.length===1?"":"s"}: ${missing.join(", ")}.`);
  const indexes = Object.fromEntries(required.map(name => [name, headers.indexOf(name)]));
  const allowedRoles = new Set(["User","Reception","Supervisor","Department Administrator","Manager","Owner","System Admin","System Owner"]);
  const output = [];
  const seen = new Set();
  for (const row of rows.slice(headerIndex + 1)) {
    const extension = String(row[indexes.extension] ?? "").trim();
    if (!extension) continue;
    if (!/^\d+$/.test(extension)) throw new Error(`Extension ${extension} must contain digits only.`);
    if (seen.has(extension)) throw new Error(`Duplicate extension ${extension} in the workbook.`);
    seen.add(extension);
    const roleValue = String(row[indexes["permission role"]] ?? "User").trim() || "User";
    if (!allowedRoles.has(roleValue)) throw new Error(`Extension ${extension} has an invalid permission role: ${roleValue}.`);
    const recording = String(row[indexes["record calls"]] ?? "No").trim().toLowerCase();
    if (!["yes","no","true","false"].includes(recording)) throw new Error(`Extension ${extension}: Record Calls must be Yes or No.`);
    output.push({
      Number: extension,
      FirstName: String(row[indexes["first name"]] ?? "").trim(),
      LastName: String(row[indexes["last name"]] ?? "").trim(),
      EmailAddress: String(row[indexes.email] ?? "").trim(),
      MobileNumber: String(row[indexes.mobile] ?? "").trim(),
      OutboundCallerId: String(row[indexes["outbound caller id"]] ?? "").trim(),
      PlannedRole: roleValue,
      RecordCalls: recording === "yes" || recording === "true",
    });
  }
  if (!output.length) throw new Error("The workbook does not contain any completed extension rows.");
  return output;
}

export function extensionLengthFromRows(rows) {
  for (const row of rows) {
    const index=row.findIndex(cell=>normalHeader(cell)==="extension length");
    if(index<0)continue;
    const raw=String(row[index+1]??"").trim();
    const match=raw.match(/^[2-5]/);
    if(!match)throw new Error("Extension Length must be selected as 2, 3, 4 or 5 digits.");
    return match[0];
  }
  return null;
}

export function rowsToExtensionSubmission(rows) {
  return {extensionDigits:extensionLengthFromRows(rows),extensions:rowsToExtensions(rows)};
}

export async function parseCustomerWorkbook(arrayBuffer, JSZipImpl = globalThis.JSZip) {
  if (!JSZipImpl) throw new Error("The local spreadsheet reader did not load.");
  const zip = await JSZipImpl.loadAsync(arrayBuffer);
  const read = async path => {
    const file = zip.file(path);
    if (!file) throw new Error(`The workbook is missing ${path}.`);
    return file.async("string");
  };
  const workbookXml = await read("xl/workbook.xml");
  const relationshipsXml = await read("xl/_rels/workbook.xml.rels");
  const sharedStringsXml = zip.file("xl/sharedStrings.xml") ? await read("xl/sharedStrings.xml") : "";
  const sharedStrings = [...sharedStringsXml.matchAll(/<(?:[\w.-]+:)?si\b[^>]*>([\s\S]*?)<\/(?:[\w.-]+:)?si>/g)].map(match =>
    [...match[1].matchAll(/<(?:[\w.-]+:)?t\b[^>]*>([\s\S]*?)<\/(?:[\w.-]+:)?t>/g)].map(text => decodeXml(text[1])).join("")
  );
  const sheets = [...workbookXml.matchAll(/<(?:[\w.-]+:)?sheet\b([^>]*)\/?\s*>/g)].map(match => ({name:attr(match[1],"name"),id:attr(match[1],"r:id")}));
  const selected = sheets.find(sheet => sheet.name === "Extensions") || sheets[0];
  if (!selected) throw new Error("The workbook does not contain a worksheet.");
  const relationships = [...relationshipsXml.matchAll(/<Relationship\b([^>]*)\/?\s*>/g)].map(match => ({id:attr(match[1],"Id"),target:attr(match[1],"Target")}));
  const target = relationships.find(item => item.id === selected.id)?.target;
  if (!target) throw new Error("Could not locate the Extensions worksheet data.");
  const sheetPath = target.startsWith("/") ? target.slice(1) : `xl/${target.replace(/^\.\//,"")}`;
  const worksheetXml = await read(sheetPath);
  const rows = [...worksheetXml.matchAll(/<(?:[\w.-]+:)?row\b[^>]*>([\s\S]*?)<\/(?:[\w.-]+:)?row>/g)].map(rowMatch => {
    const row = [];
    for (const cellMatch of rowMatch[1].matchAll(/<(?:[\w.-]+:)?c\b([^>\/]*)>([\s\S]*?)<\/(?:[\w.-]+:)?c>/g)) {
      const attributes = cellMatch[1], body = cellMatch[2];
      const index = columnIndex(attr(attributes,"r"));
      const type = attr(attributes,"t");
      const raw = body.match(/<(?:[\w.-]+:)?v\b[^>]*>([\s\S]*?)<\/(?:[\w.-]+:)?v>/)?.[1] ?? "";
      const inline = [...body.matchAll(/<(?:[\w.-]+:)?t\b[^>]*>([\s\S]*?)<\/(?:[\w.-]+:)?t>/g)].map(match => decodeXml(match[1])).join("");
      row[index] = type === "s" ? (sharedStrings[Number(raw)] ?? "") : type === "inlineStr" ? inline : decodeXml(raw);
    }
    return row;
  });
  return rowsToExtensionSubmission(rows);
}
