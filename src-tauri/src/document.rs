use crate::models::TablePreview;
use quick_xml::escape::resolve_xml_entity;
use quick_xml::events::{BytesStart, Event};
use quick_xml::Reader;
use std::fs::File;
use std::io::Read;
use std::path::Path;
use zip::ZipArchive;

const MAX_DOCX_XML: usize = 12 * 1024 * 1024;
const MAX_DOCX_HTML: usize = 2 * 1024 * 1024;
const MAX_DOCX_BLOCKS: usize = 5000;
const MAX_CSV_BYTES: usize = 8 * 1024 * 1024;
const MAX_TABLE_ROWS: usize = 500;
const MAX_TABLE_COLS: usize = 40;
const MAX_CELL_CHARS: usize = 300;

fn escape_html(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for ch in text.chars() {
        match ch {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&#39;"),
            _ => out.push(ch),
        }
    }
    out
}

fn attr_value(start: &BytesStart<'_>, name: &str) -> Option<String> {
    start
        .attributes()
        .flatten()
        .find(|attr| attr.key.local_name().as_ref() == name)
        .map(|attr| attr.value.to_string())
}

fn heading_level(style: &str) -> Option<u8> {
    let lower = style.trim().to_lowercase();
    for prefix in ["heading", "título", "titulo"] {
        if let Some(rest) = lower.strip_prefix(prefix) {
            if let Ok(level) = rest.trim().parse::<u8>() {
                if (1..=6).contains(&level) {
                    return Some(level);
                }
            }
        }
    }
    match lower.as_str() {
        "title" => Some(1),
        "subtitle" => Some(2),
        _ => None,
    }
}

fn paragraph_block(text: &str, style: &str, list: bool) -> String {
    let text = text.trim();
    if text.is_empty() {
        return String::new();
    }
    let escaped = escape_html(text)
        .replace('\n', "<br>")
        .replace('\t', "&emsp;");
    if let Some(level) = heading_level(style) {
        format!("<h{level}>{escaped}</h{level}>")
    } else if list {
        format!(
            "<div class=\"docx-li\"><span class=\"docx-bullet\">•</span><span>{escaped}</span></div>"
        )
    } else {
        format!("<p>{escaped}</p>")
    }
}

fn table_block(rows: &[Vec<String>]) -> String {
    if rows.is_empty() {
        return String::new();
    }
    let columns = rows.iter().map(Vec::len).max().unwrap_or(0);
    if columns == 0 {
        return String::new();
    }
    let mut out = String::from("<div class=\"docx-table-wrap\"><table class=\"docx-table\">");
    for (row_index, row) in rows.iter().enumerate() {
        out.push_str("<tr>");
        let tag = if row_index == 0 { "th" } else { "td" };
        for column in 0..columns {
            let cell = row.get(column).map(String::as_str).unwrap_or("");
            out.push('<');
            out.push_str(tag);
            out.push('>');
            out.push_str(&escape_html(cell).replace('\n', "<br>"));
            out.push_str("</");
            out.push_str(tag);
            out.push('>');
        }
        out.push_str("</tr>");
    }
    out.push_str("</table></div>");
    out
}

/// Extrae texto y tablas básicas de un .docx usando word/document.xml.
pub fn docx_preview(path: &Path) -> Result<(String, bool), String> {
    let file = File::open(path).map_err(|e| format!("No se pudo abrir el documento Word: {e}"))?;
    let mut archive =
        ZipArchive::new(file).map_err(|e| format!("El archivo Word no es válido: {e}"))?;
    let mut entry = archive
        .by_name("word/document.xml")
        .map_err(|_| "El archivo Word no contiene texto legible.".to_string())?;

    let mut bytes = Vec::new();
    entry
        .by_ref()
        .take(MAX_DOCX_XML as u64 + 1)
        .read_to_end(&mut bytes)
        .map_err(|e| format!("No se pudo leer el documento Word: {e}"))?;
    if bytes.len() > MAX_DOCX_XML {
        return Err("El documento Word es demasiado grande para la vista previa.".into());
    }
    let xml = String::from_utf8_lossy(&bytes);

    let mut reader = Reader::from_str(&xml);
    reader.config_mut().trim_text(false);

    let mut blocks: Vec<String> = Vec::new();
    let mut paragraph = String::new();
    let mut paragraph_style = String::new();
    let mut paragraph_list = false;
    let mut in_text = false;
    let mut table_depth = 0usize;
    let mut table_rows: Vec<Vec<String>> = Vec::new();
    let mut current_row: Vec<String> = Vec::new();
    let mut current_cell: Option<String> = None;
    let mut truncated = false;

    loop {
        if blocks.len() >= MAX_DOCX_BLOCKS {
            truncated = true;
            break;
        }
        let event = reader
            .read_event()
            .map_err(|e| format!("No se pudo interpretar el documento Word: {e}"))?;
        match event {
            Event::Start(start) => {
                match start.local_name().as_ref() {
                    "p" => {
                        paragraph.clear();
                        paragraph_style.clear();
                        paragraph_list = false;
                        in_text = false;
                    }
                    "pStyle" => {
                        paragraph_style = attr_value(&start, "val").unwrap_or_default();
                    }
                    "numPr" => paragraph_list = true,
                    "t" => in_text = true,
                    "tab" => paragraph.push('\t'),
                    "br" | "cr" => paragraph.push('\n'),
                    "drawing" | "pict" => paragraph.push_str("[Imagen]"),
                    "tbl" => {
                        table_depth += 1;
                        if table_depth == 1 {
                            table_rows.clear();
                        }
                    }
                    "tr" if table_depth == 1 => current_row.clear(),
                    "tc" if table_depth == 1 => current_cell = Some(String::new()),
                    _ => {}
                }
            }
            Event::Empty(start) => match start.local_name().as_ref() {
                "pStyle" => {
                    paragraph_style = attr_value(&start, "val").unwrap_or_default();
                }
                "numPr" => paragraph_list = true,
                "tab" => paragraph.push('\t'),
                "br" | "cr" => paragraph.push('\n'),
                "drawing" | "pict" => paragraph.push_str("[Imagen]"),
                _ => {}
            },
            Event::End(end) => match end.local_name().as_ref() {
                "t" => in_text = false,
                "p" => {
                    let text = paragraph.trim();
                    if let Some(cell) = current_cell.as_mut() {
                        if !text.is_empty() {
                            if !cell.is_empty() {
                                cell.push('\n');
                            }
                            cell.push_str(text);
                        }
                    } else {
                        let block = paragraph_block(&paragraph, &paragraph_style, paragraph_list);
                        if !block.is_empty() {
                            blocks.push(block);
                        }
                    }
                    paragraph.clear();
                    paragraph_style.clear();
                    paragraph_list = false;
                }
                "tc" if table_depth == 1 => {
                    let cell = current_cell.take().unwrap_or_default();
                    current_row.push(cell.trim().to_string());
                }
                "tr" if table_depth == 1 => {
                    if !current_row.is_empty() {
                        table_rows.push(std::mem::take(&mut current_row));
                    }
                }
                "tbl" => {
                    if table_depth > 0 {
                        table_depth -= 1;
                        if table_depth == 0 {
                            let block = table_block(&table_rows);
                            if !block.is_empty() {
                                blocks.push(block);
                            }
                            table_rows.clear();
                        }
                    }
                }
                _ => {}
            },
            Event::Text(text) => {
                if in_text {
                    paragraph.push_str(text.as_ref());
                }
            }
            Event::GeneralRef(reference) => {
                if in_text {
                    let name = reference.as_ref();
                    if let Some(value) = resolve_xml_entity(name) {
                        paragraph.push_str(value);
                    } else {
                        paragraph.push('&');
                        paragraph.push_str(&name);
                        paragraph.push(';');
                    }
                }
            }
            Event::CData(text) => {
                if in_text {
                    paragraph.push_str(text.as_ref());
                }
            }
            Event::Eof => break,
            _ => {}
        }
    }

    let mut html = String::from("<div class=\"docx-page\">");
    if blocks.is_empty() {
        html.push_str("<p class=\"docx-empty\">Este documento no contiene texto que se pueda mostrar.</p>");
    } else {
        for block in blocks {
            if html.len() + block.len() + 8 > MAX_DOCX_HTML {
                truncated = true;
                break;
            }
            html.push_str(&block);
        }
    }
    if truncated {
        html.push_str("<p class=\"docx-note\">Vista parcial del documento.</p>");
    }
    html.push_str("</div>");
    Ok((html, truncated))
}

fn decode_csv(bytes: &[u8]) -> String {
    let bytes = bytes.strip_prefix(&[0xEF, 0xBB, 0xBF]).unwrap_or(bytes);
    match std::str::from_utf8(bytes) {
        Ok(text) => text.to_string(),
        Err(_) => {
            let (text, _, _) = encoding_rs::WINDOWS_1252.decode(bytes);
            text.into_owned()
        }
    }
}

fn detect_delimiter(text: &str, tsv: bool) -> u8 {
    if tsv {
        return b'\t';
    }
    let first = text.lines().next().unwrap_or("");
    let mut best = b',';
    let mut best_count = 0usize;
    for delimiter in [',', ';', '\t', '|'] {
        let count = first.chars().filter(|value| *value == delimiter).count();
        if count > best_count {
            best_count = count;
            best = delimiter as u8;
        }
    }
    best
}

fn delimiter_label(delimiter: u8) -> &'static str {
    match delimiter {
        b';' => "punto y coma",
        b'\t' => "tabulador",
        b'|' => "barra vertical",
        _ => "coma",
    }
}

fn clean_cell(value: &str, truncated: &mut bool) -> String {
    let text = value.trim().replace('\r', "");
    let mut chars = text.chars();
    let short: String = chars.by_ref().take(MAX_CELL_CHARS).collect();
    if chars.next().is_some() {
        *truncated = true;
        format!("{short}…")
    } else {
        short
    }
}

fn pad_row(row: &mut Vec<String>, columns: usize, prefix: &str) {
    while row.len() < columns {
        row.push(format!("{prefix} {}", row.len() + 1));
    }
    row.truncate(columns);
}

pub fn csv_preview(path: &Path, tsv: bool) -> Result<TablePreview, String> {
    let meta = std::fs::metadata(path).map_err(|e| format!("No se pudo abrir el archivo: {e}"))?;
    let mut file = File::open(path).map_err(|e| format!("No se pudo abrir el archivo: {e}"))?;
    let mut bytes = Vec::new();
    file.by_ref()
        .take(MAX_CSV_BYTES as u64 + 1)
        .read_to_end(&mut bytes)
        .map_err(|e| format!("No se pudo leer el archivo: {e}"))?;
    let mut truncated = meta.len() > MAX_CSV_BYTES as u64;
    if bytes.len() > MAX_CSV_BYTES {
        bytes.truncate(MAX_CSV_BYTES);
        truncated = true;
    }

    let text = decode_csv(&bytes);
    let delimiter = detect_delimiter(&text, tsv);
    let mut reader = csv::ReaderBuilder::new()
        .delimiter(delimiter)
        .flexible(true)
        .has_headers(false)
        .from_reader(text.as_bytes());

    let mut raw_rows: Vec<Vec<String>> = Vec::new();
    for record in reader.records() {
        match record {
            Ok(record) => {
                let row = record
                    .iter()
                    .map(|value| clean_cell(value, &mut truncated))
                    .collect::<Vec<_>>();
                raw_rows.push(row);
                if raw_rows.len() > MAX_TABLE_ROWS + 1 {
                    truncated = true;
                    raw_rows.truncate(MAX_TABLE_ROWS + 1);
                    break;
                }
            }
            Err(_) => {
                truncated = true;
                break;
            }
        }
    }

    let columns = raw_rows
        .iter()
        .map(Vec::len)
        .max()
        .unwrap_or(0)
        .min(MAX_TABLE_COLS);
    if raw_rows.iter().any(|row| row.len() > columns) {
        truncated = true;
    }

    let mut headers = if raw_rows.is_empty() {
        Vec::new()
    } else {
        raw_rows.remove(0)
    };
    if headers.iter().all(|value| value.trim().is_empty()) && raw_rows.is_empty() {
        return Ok(TablePreview {
            headers,
            rows: Vec::new(),
            delimiter: delimiter_label(delimiter).into(),
            truncated,
        });
    }
    pad_row(&mut headers, columns, "Columna");

    let mut rows = raw_rows;
    for row in &mut rows {
        pad_row(row, columns, "Columna");
    }

    Ok(TablePreview {
        headers,
        rows,
        delimiter: delimiter_label(delimiter).into(),
        truncated,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_csv_with_semicolons_and_quotes() {
        let path = std::env::temp_dir().join("tero-test.csv");
        std::fs::write(
            &path,
            "nombre;edad;nota\nAna;34;\"Hola; mundo\"\nLuis;28;\"Linea 1\nLinea 2\"\n",
        )
        .expect("csv");
        let table = csv_preview(&path, false).expect("tabla");
        let _ = std::fs::remove_file(&path);
        assert_eq!(table.headers, vec!["nombre", "edad", "nota"]);
        assert_eq!(table.rows.len(), 2);
        assert_eq!(table.rows[0][2], "Hola; mundo");
        assert_eq!(table.rows[1][2], "Linea 1\nLinea 2");
        assert!(!table.truncated);
    }

    #[test]
    fn escapes_docx_paragraph_text() {
        assert_eq!(
            paragraph_block("Hola <mundo> & \"todos\"", "", false),
            "<p>Hola &lt;mundo&gt; &amp; &quot;todos&quot;</p>"
        );
    }

    #[test]
    fn detects_heading_styles() {
        assert_eq!(heading_level("Heading2"), Some(2));
        assert_eq!(heading_level("Título 3"), Some(3));
        assert_eq!(heading_level("Normal"), None);
    }
}
