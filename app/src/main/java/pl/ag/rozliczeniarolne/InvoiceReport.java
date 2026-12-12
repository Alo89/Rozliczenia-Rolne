package pl.ag.rozliczeniarolne;

import java.io.IOException;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;
import org.json.JSONArray;
import org.json.JSONException;

final class InvoiceReport {
    private static final String WORD_NS = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";

    static void write(OutputStream output, JSONArray columns, JSONArray rows, JSONArray totals, String from, String to)
            throws IOException, JSONException {
        int columnCount = columns.length();
        if (columnCount == 0) throw new JSONException("Raport nie zawiera kolumn");
        if (totals.length() != columnCount) throw new JSONException("Nieprawidłowa liczba kolumn w podsumowaniu");
        try (ZipOutputStream zip = new ZipOutputStream(output)) {
            add(zip, "[Content_Types].xml",
                    "<Types xmlns=\"http://schemas.openxmlformats.org/package/2006/content-types\">"
                    + "<Default Extension=\"rels\" ContentType=\"application/vnd.openxmlformats-package.relationships+xml\"/>"
                    + "<Override PartName=\"/word/document.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml\"/></Types>");
            add(zip, "_rels/.rels",
                    "<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\">"
                    + "<Relationship Id=\"rId1\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument\" Target=\"word/document.xml\"/></Relationships>");

            StringBuilder document = new StringBuilder("<w:document xmlns:w=\"").append(WORD_NS)
                    .append("\"><w:body>").append(paragraph("Spis faktur do zwrotu akcyzy", true))
                    .append(paragraph(periodLabel(from, to), false))
                    .append("<w:tbl><w:tblPr><w:tblW w:w=\"5000\" w:type=\"pct\"/><w:tblBorders>");
            for (String edge : new String[]{"top", "left", "bottom", "right", "insideH", "insideV"}) {
                document.append("<w:").append(edge).append(" w:val=\"single\" w:sz=\"4\"/>");
            }
            document.append("</w:tblBorders></w:tblPr><w:tblGrid>");
            int ordinalIndex = -1;
            for (int column = 0; column < columnCount; column++) {
                if ("Lp.".equals(columns.getString(column))) ordinalIndex = column;
            }
            boolean narrowOrdinal = ordinalIndex >= 0 && columnCount > 1;
            int columnWidth = narrowOrdinal ? (15038 - 650) / (columnCount - 1) : 15038 / columnCount;
            for (int column = 0; column < columnCount; column++) {
                int width = narrowOrdinal && column == ordinalIndex ? 650 : columnWidth;
                document.append("<w:gridCol w:w=\"").append(width).append("\"/>");
            }
            document.append("</w:tblGrid>");
            addRow(document, columns, true, true);
            for (int index = 0; index < rows.length(); index++) {
                JSONArray row = rows.getJSONArray(index);
                if (row.length() != columnCount) throw new JSONException("Nieprawidłowa liczba kolumn w wierszu");
                addRow(document, row, false, false);
            }
            addRow(document, totals, false, true);
            document.append("</w:tbl><w:sectPr><w:pgSz w:w=\"16838\" w:h=\"11906\" w:orient=\"landscape\"/>")
                    .append("<w:pgMar w:top=\"900\" w:right=\"900\" w:bottom=\"900\" w:left=\"900\" "
                            + "w:header=\"400\" w:footer=\"400\" w:gutter=\"0\"/></w:sectPr></w:body></w:document>");
            add(zip, "word/document.xml", document.toString());
        }
    }

    private static String periodLabel(String from, String to) {
        if (from.isEmpty() && to.isEmpty()) return "Okres rozliczenia: cały okres";
        String start = from.isEmpty() ? "" : "od " + from;
        String end = to.isEmpty() ? "" : "do " + to;
        return "Okres rozliczenia: " + (start + " " + end).trim();
    }

    private static void addRow(StringBuilder document, JSONArray cells, boolean header, boolean bold) throws JSONException {
        document.append("<w:tr>");
        if (header) document.append("<w:trPr><w:tblHeader/></w:trPr>");
        for (int index = 0; index < cells.length(); index++) {
            document.append("<w:tc>").append(paragraph(cells.getString(index), bold)).append("</w:tc>");
        }
        document.append("</w:tr>");
    }

    private static String paragraph(String value, boolean bold) {
        StringBuilder safe = new StringBuilder();
        value.codePoints().filter(c -> c == 9 || c == 10 || c == 13 || c >= 32 && c <= 0xD7FF
                || c >= 0xE000 && c <= 0xFFFD || c >= 0x10000 && c <= 0x10FFFF).forEach(safe::appendCodePoint);
        String escaped = safe.toString().replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;");
        return "<w:p><w:r>" + (bold ? "<w:rPr><w:b/></w:rPr>" : "")
                + "<w:t xml:space=\"preserve\">" + escaped + "</w:t></w:r></w:p>";
    }

    private static void add(ZipOutputStream zip, String path, String content) throws IOException {
        zip.putNextEntry(new ZipEntry(path));
        zip.write(("<?xml version=\"1.0\" encoding=\"UTF-8\"?>" + content).getBytes(StandardCharsets.UTF_8));
        zip.closeEntry();
    }
}
