/**
 * BaChan Bento Box — Puente Google Apps Script (Opción 3B)
 * Archivo: Extensiones -> Apps Script dentro del libro "Bachan Escandallos"
 *
 * Propósito:
 *   Recibe llamadas autenticadas desde la Supabase Edge Function `sheets-sync`
 *   para leer índices (batchGet) y aplicar escrituras atómicas (batchUpdate)
 *   sin requerir claves de Service Account de Google Cloud.
 *
 * Seguridad:
 *   Guarda la propiedad `SYNC_SECRET` en:
 *   Configuración del proyecto (engranaje) -> Propiedades de la secuencia de comandos
 */

function doPost(e) {
  var lock = LockService.getScriptLock();
  try {
    if (!e || !e.postData || !e.postData.contents) {
      return jsonResponse({ ok: false, error: "Empty request body" });
    }

    var payload = JSON.parse(e.postData.contents);
    var expectedSecret = PropertiesService.getScriptProperties().getProperty("SYNC_SECRET") || "";

    if (!expectedSecret || payload.secret !== expectedSecret) {
      return jsonResponse({ ok: false, error: "Unauthorized: invalid SYNC_SECRET" });
    }

    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var action = payload.action;

    if (action === "ping") {
      return jsonResponse({
        ok: true,
        spreadsheet: ss.getName(),
        id: ss.getId(),
        timestamp: new Date().toISOString()
      });
    }

    if (action === "readExternalSheet") {
      var extId = payload.spreadsheetId;
      var extSheetName = payload.sheetName || "";
      if (!extId) {
        return jsonResponse({ ok: false, error: "Missing spreadsheetId" });
      }
      var extSs = SpreadsheetApp.openById(extId);
      var extSheet = extSheetName ? extSs.getSheetByName(extSheetName) : null;
      if (!extSheet) {
        extSheet = extSs.getSheets()[0];
      }
      var lastRow = extSheet.getLastRow();
      var lastCol = Math.min(Math.max(extSheet.getLastColumn(), 13), 20);
      if (lastRow <= 0) {
        return jsonResponse({ ok: true, spreadsheetName: extSs.getName(), sheetName: extSheet.getName(), rows: [] });
      }
      var extVals = extSheet.getRange(1, 1, lastRow, lastCol).getDisplayValues();
      return jsonResponse({
        ok: true,
        spreadsheetName: extSs.getName(),
        sheetName: extSheet.getName(),
        rows: extVals
      });
    }

    if (action === "batchGet") {
      var ranges = payload.ranges || [];
      var result = {};
      for (var i = 0; i < ranges.length; i++) {
        var a1 = ranges[i];
        var vals = ss.getRange(a1).getValues();
        result[a1] = vals.map(function (row) {
          return row.map(function (cell) {
            if (cell === null || cell === undefined) return "";
            if (cell instanceof Date) {
              return Utilities.formatDate(cell, "Europe/Madrid", "yyyy-MM-dd");
            }
            return String(cell);
          });
        });
      }
      return jsonResponse({ ok: true, ranges: result });
    }

    if (action === "batchUpdate") {
      lock.waitLock(25000);
      var rawOps = payload.raw || [];
      var userEnteredOps = payload.userEntered || [];

      // 1. Escrituras RAW (texto literal: protege teléfonos '+34...', IDs y notas)
      for (var r = 0; r < rawOps.length; r++) {
        var op = rawOps[r];
        if (!op.values || !op.values.length) continue;
        var safeValues = op.values.map(function (row) {
          return row.map(function (cell) {
            if (cell === null || cell === undefined) return "";
            if (typeof cell === "string" && /^[=+\-@]/.test(cell)) {
              return "'" + cell; // Fuerza texto literal sin alterar formato de celda
            }
            return cell;
          });
        });
        ss.getRange(op.range).setValues(safeValues);
      }

      // 2. Escrituras USER_ENTERED (números nativos, fechas ISO y fórmulas en sintaxis EN)
      for (var u = 0; u < userEnteredOps.length; u++) {
        var uop = userEnteredOps[u];
        if (!uop.values || !uop.values.length) continue;
        var parsedValues = uop.values.map(function (row) {
          return row.map(function (cell) {
            if (cell === null || cell === undefined) return "";
            if (typeof cell === "string" && /^\d{4}-\d{2}-\d{2}$/.test(cell)) {
              var parts = cell.split("-");
              return new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
            }
            return cell;
          });
        });
        ss.getRange(uop.range).setValues(parsedValues);
      }

      SpreadsheetApp.flush();
      return jsonResponse({
        ok: true,
        applied: { raw: rawOps.length, userEntered: userEnteredOps.length }
      });
    }

    return jsonResponse({ ok: false, error: "Unknown action: " + action });
  } catch (err) {
    return jsonResponse({ ok: false, error: String(err && err.message ? err.message : err) });
  } finally {
    try {
      lock.releaseLock();
    } catch (_) {}
  }
}

function jsonResponse(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
