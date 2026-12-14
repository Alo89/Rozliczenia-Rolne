package pl.ag.rozliczeniarolne;

import android.app.Activity;
import android.content.ClipData;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Matrix;
import android.graphics.Rect;
import android.util.Base64;
import java.io.ByteArrayOutputStream;
import android.content.Intent;
import android.content.res.Configuration;
import android.net.Uri;
import android.os.Bundle;
import android.provider.MediaStore;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import androidx.core.content.FileProvider;
import com.google.mlkit.vision.common.InputImage;
import com.google.mlkit.vision.text.TextRecognition;
import com.google.mlkit.vision.text.TextRecognizer;
import com.google.mlkit.vision.text.latin.TextRecognizerOptions;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.file.Files;
import java.time.LocalDate;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONArray;
import org.json.JSONObject;

public final class MainActivity extends Activity {
    private static final String HOME = "file:///android_asset/index.html";
    private static final String DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
    private static final int PICK = 1, CAMERA = 2, REPORT = 3, INSTALL = 4;
    private static final long IMAGE_LIMIT = 40L * 1024 * 1024;
    private final ExecutorService files = Executors.newSingleThreadExecutor();
    private WebView web;
    private EntryStore store;
    private Updater updater;
    private File cameraFile;
    private volatile String draftPhoto = "";
    private TextRecognizer recognizer;
    private String reportRows;

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        store = new EntryStore(this);
        updater = new Updater(this);
        if (state != null) {
            String name = state.getString("camera");
            if (isUuid(name)) cameraFile = new File(new File(getCacheDir(), "camera"), name);
            reportRows = state.getString("report");
        }
        web = new WebView(this);
        web.getSettings().setJavaScriptEnabled(true);
        web.getSettings().setAllowFileAccess(false);
        web.getSettings().setAllowContentAccess(false);
        web.getSettings().setBlockNetworkLoads(true);
        web.setWebChromeClient(new WebChromeClient());
        web.addJavascriptInterface(new Bridge(), "Native");
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return !HOME.equals(request.getUrl().toString());
            }
        });
        setContentView(web);
        web.loadUrl(HOME);
        if (state == null) updater.check(false);
    }

    @Override public void onConfigurationChanged(Configuration configuration) {
        super.onConfigurationChanged(configuration);
        callWeb("updateSystemTheme");
    }

    @Override protected void onSaveInstanceState(Bundle state) {
        super.onSaveInstanceState(state);
        if (cameraFile != null) state.putString("camera", cameraFile.getName());
        if (reportRows != null && reportRows.length() < 100_000) state.putString("report", reportRows);
    }

    private final class Bridge {
        @JavascriptInterface public String list() {
            try { return store.list().toString(); }
            catch (Exception e) { return error("Nie udało się odczytać rejestru."); }
        }

        @JavascriptInterface public String save(String payload) {
            try {
                JSONObject entry = new JSONObject(payload);
                String id = entry.optString("id");
                if (id.isEmpty()) id = UUID.randomUUID().toString();
                if (!isUuid(id)) return error("Nieprawidłowy identyfikator wpisu.");
                entry.put("id", id);
                LocalDate.parse(entry.getString("date"));
                String purchaseDate = entry.optString("purchaseDate");
                if (!purchaseDate.isEmpty()) LocalDate.parse(purchaseDate);
                boolean invoice = "invoice".equals(entry.optString("type"));
                if (entry.isNull("gross")) {
                    if (invoice) return error("Podaj dodatnią kwotę brutto faktury.");
                } else if (entry.getLong("gross") <= 0) return error("Podaj dodatnią kwotę brutto.");
                String oldPhoto = store.photoFor(id);
                String photo = entry.optString("photo");
                if (!photo.isEmpty() && !photo.equals(oldPhoto) && !photo.equals(draftPhoto)) {
                    return error("Zdjęcie jest niedostępne.");
                }
                store.save(entry);
                if (!oldPhoto.equals(photo)) deletePhoto(oldPhoto);
                discardDraft(photo);
                return "{}";
            } catch (Exception e) { return error("Nie udało się zapisać pozycji."); }
        }

        @JavascriptInterface public String remove(String id) {
            try {
                String photo = store.photoFor(id);
                store.delete(id);
                deletePhoto(photo);
                return "{}";
            } catch (Exception e) { return error("Nie udało się usunąć pozycji."); }
        }

        @JavascriptInterface public void discardPhoto() { discardDraft(""); }

        @JavascriptInterface public void pickPhoto(boolean camera) {
            runOnUiThread(() -> {
                try {
                    if (camera) {
                        File dir = new File(getCacheDir(), "camera");
                        Files.createDirectories(dir.toPath());
                        cameraFile = new File(dir, UUID.randomUUID().toString());
                        Uri uri = uriFor(cameraFile);
                        Intent intent = new Intent(MediaStore.ACTION_IMAGE_CAPTURE);
                        intent.putExtra(MediaStore.EXTRA_OUTPUT, uri);
                        intent.setClipData(ClipData.newRawUri("Zdjęcie faktury", uri));
                        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
                        startActivityForResult(intent, CAMERA);
                    } else {
                        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
                        intent.setType("image/*").addCategory(Intent.CATEGORY_OPENABLE);
                        startActivityForResult(intent, PICK);
                    }
                } catch (Exception e) { photoResult("", "", "Nie udało się otworzyć aparatu lub galerii."); }
            });
        }

        @JavascriptInterface public void recognizeRegion(String base64, String requestId) {
            files.execute(() -> {
                try {
                    byte[] data = Base64.decode(base64, Base64.DEFAULT);
                    Bitmap bitmap = BitmapFactory.decodeByteArray(data, 0, data.length);
                    if (bitmap == null) throw new IOException("Nie udało się odczytać fragmentu");
                    runOnUiThread(() -> {
                        if (isDestroyed() || isFinishing()) { bitmap.recycle(); return; }
                        if (recognizer == null) recognizer = TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS);
                        recognizer.process(InputImage.fromBitmap(bitmap, 0))
                                .addOnSuccessListener(result -> callWeb("ocrRegionResult", requestId, result.getText(), ""))
                                .addOnFailureListener(error -> callWeb("ocrRegionResult", requestId, "", "Nie udało się odczytać zaznaczenia."))
                                .addOnCompleteListener(result -> bitmap.recycle());
                    });
                } catch (Exception e) {
                    callWeb("ocrRegionResult", requestId, "", "Nie udało się otworzyć zaznaczenia.");
                }
            });
        }

        @JavascriptInterface public void recognizeDocument(String base64, String requestId) {
            files.execute(() -> {
                try {
                    byte[] data = Base64.decode(base64, Base64.DEFAULT);
                    Bitmap bitmap = BitmapFactory.decodeByteArray(data, 0, data.length);
                    if (bitmap == null) throw new IOException("Nie udało się otworzyć obrazu");
                    runOnUiThread(() -> {
                        if (isDestroyed() || isFinishing()) { bitmap.recycle(); return; }
                        if (recognizer == null) recognizer = TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS);
                        recognizer.process(InputImage.fromBitmap(bitmap, 0))
                                .addOnSuccessListener(result -> {
                                    try {
                                        callWeb("ocrDocumentResult", requestId, result.getText(),
                                                textLines(result, bitmap.getWidth(), bitmap.getHeight()).toString(), "");
                                    } catch (Exception e) {
                                        callWeb("ocrDocumentResult", requestId, "", "[]", "Nie udało się odczytać obrazu.");
                                    }
                                })
                                .addOnFailureListener(error -> callWeb("ocrDocumentResult", requestId, "", "[]", "Nie udało się odczytać obrazu."))
                                .addOnCompleteListener(result -> bitmap.recycle());
                    });
                } catch (Exception e) {
                    callWeb("ocrDocumentResult", requestId, "", "[]", "Nie udało się otworzyć obrazu.");
                }
            });
        }

        @JavascriptInterface public void viewPhoto(String id) {
            runOnUiThread(() -> {
                try {
                    if (!isUuid(id) || !photoFile(id).isFile()) throw new IOException();
                    startActivity(new Intent(Intent.ACTION_VIEW).setDataAndType(uriFor(photoFile(id)), "image/*")
                            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION));
                } catch (Exception e) { notifyWeb("Nie udało się otworzyć zdjęcia."); }
            });
        }

        @JavascriptInterface public void exportReport(String rows) {
            runOnUiThread(() -> {
                if (reportRows != null) return;
                try {
                    reportRows = rows;
                    Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT);
                    intent.addCategory(Intent.CATEGORY_OPENABLE).setType(DOCX);
                    intent.putExtra(Intent.EXTRA_TITLE, "Faktury-" + LocalDate.now() + ".docx");
                    startActivityForResult(intent, REPORT);
                } catch (Exception e) {
                    reportRows = null;
                    notifyWeb("Nie udało się otworzyć okna zapisu.");
                }
            });
        }

        @JavascriptInterface public boolean systemDark() {
            return (getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK)
                    == Configuration.UI_MODE_NIGHT_YES;
        }

        @JavascriptInterface public String getSettings() {
            String legacy = getSharedPreferences("settings", MODE_PRIVATE).getString("configuration", "{}");
            return store.settings(legacy);
        }

        @JavascriptInterface public boolean saveSettings(String payload) {
            try {
                store.saveSettings(payload);
                return true;
            } catch (Exception e) {
                return false;
            }
        }

        @JavascriptInterface public boolean renameCategory(String payload) {
            try {
                JSONObject request = new JSONObject(payload);
                String name = request.getString("name");
                if (name.isEmpty() || name.length() > 80) return false;
                store.renameCategory(request.getJSONArray("entries"), name, request.getJSONObject("settings").toString());
                return true;
            } catch (Exception e) {
                return false;
            }
        }

        @JavascriptInterface public void checkUpdate() { runOnUiThread(() -> updater.check(true)); }

        @JavascriptInterface public String version() {
            try { return getPackageManager().getPackageInfo(getPackageName(), 0).versionName; }
            catch (Exception e) { return ""; }
        }
    }

    @Override protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        Uri uri = data == null ? null : data.getData();
        if (request == INSTALL) {
            updater.resumeInstall();
        } else if (request == REPORT) {
            String rows = reportRows;
            reportRows = null;
            if (result == RESULT_OK && uri != null && rows != null) writeReport(uri, rows);
        } else if (request == PICK || request == CAMERA) {
            File photo = request == CAMERA ? cameraFile : null;
            if (request == CAMERA) cameraFile = null;
            if (result == RESULT_OK && (photo != null || uri != null)) {
                files.execute(() -> readPhoto(photo, uri));
            } else {
                if (photo != null) photo.delete();
                photoResult("", "", "");
            }
        }
    }

    private void readPhoto(File camera, Uri picked) {
        String id = UUID.randomUUID().toString();
        File stored = photoFile(id);
        try {
            Files.createDirectories(stored.getParentFile().toPath());
            try (InputStream input = camera == null ? getContentResolver().openInputStream(picked)
                    : Files.newInputStream(camera.toPath());
                 OutputStream output = Files.newOutputStream(stored.toPath())) {
                if (input == null) throw new IOException();
                byte[] buffer = new byte[16384];
                long total = 0;
                for (int read; (read = input.read(buffer)) != -1;) {
                    total += read;
                    if (total > IMAGE_LIMIT) throw new IOException();
                    output.write(buffer, 0, read);
                }
            }
            InputImage image = InputImage.fromFilePath(this, Uri.fromFile(stored));
            runOnUiThread(() -> {
                if (isDestroyed() || isFinishing()) {
                    stored.delete();
                    return;
                }
                if (recognizer == null) recognizer = TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS);
                recognizer.process(image)
                        .addOnSuccessListener(text -> finishPhotoWithBoxes(id, image, text))
                        .addOnFailureListener(e -> finishPhoto(id, "", "Zdjęcie dodano. Uzupełnij dane ręcznie."));
            });
        } catch (Exception e) {
            stored.delete();
            photoResult("", "", "Nie udało się odczytać zdjęcia. Wybierz inny plik (maks. 40 MB).");
        } finally {
            if (camera != null) camera.delete();
        }
    }

    private void finishPhotoWithBoxes(String id, InputImage image, com.google.mlkit.vision.text.Text text) {
        try {
            BitmapFactory.Options options = new BitmapFactory.Options();
            options.inSampleSize = Math.max(1, Math.max(image.getWidth(), image.getHeight()) / 1400);
            Bitmap bitmap = BitmapFactory.decodeFile(photoFile(id).getPath(), options);
            if (bitmap == null) throw new IOException("Nie udało się otworzyć zdjęcia");
            if (image.getRotationDegrees() != 0) {
                Matrix matrix = new Matrix();
                matrix.postRotate(image.getRotationDegrees());
                Bitmap rotated = Bitmap.createBitmap(bitmap, 0, 0, bitmap.getWidth(), bitmap.getHeight(), matrix, true);
                if (rotated != bitmap) bitmap.recycle();
                bitmap = rotated;
            }
            ByteArrayOutputStream output = new ByteArrayOutputStream();
            bitmap.compress(Bitmap.CompressFormat.JPEG, 80, output);
            bitmap.recycle();
            int width = image.getWidth(), height = image.getHeight();
            if (image.getRotationDegrees() == 90 || image.getRotationDegrees() == 270) {
                int swap = width; width = height; height = swap;
            }
            JSONArray lines = textLines(text, width, height);
            if (isDestroyed() || isFinishing()) { deletePhoto(id); return; }
            discardDraft("");
            draftPhoto = id;
            callWeb("photoResult", id, text.getText(), "", lines.toString(),
                    Base64.encodeToString(output.toByteArray(), Base64.NO_WRAP));
        } catch (Exception e) {
            finishPhoto(id, text.getText(), "Nie udało się przygotować podglądu. Sprawdź odczytane dane.");
        }
    }

    private JSONArray textLines(com.google.mlkit.vision.text.Text text, int width, int height) throws Exception {
        JSONArray lines = new JSONArray();
        for (com.google.mlkit.vision.text.Text.TextBlock block : text.getTextBlocks()) {
            for (com.google.mlkit.vision.text.Text.Line line : block.getLines()) {
                Rect box = line.getBoundingBox();
                if (box == null) continue;
                JSONObject item = new JSONObject();
                item.put("text", line.getText());
                item.put("x", (double) box.left / width);
                item.put("y", (double) box.top / height);
                item.put("w", (double) box.width() / width);
                item.put("h", (double) box.height() / height);
                JSONArray words = new JSONArray();
                for (com.google.mlkit.vision.text.Text.Element word : line.getElements()) {
                    Rect wordBox = word.getBoundingBox();
                    if (wordBox == null) continue;
                    JSONObject entry = new JSONObject();
                    entry.put("text", word.getText());
                    entry.put("x", (double) wordBox.left / width);
                    entry.put("y", (double) wordBox.top / height);
                    entry.put("w", (double) wordBox.width() / width);
                    entry.put("h", (double) wordBox.height() / height);
                    words.put(entry);
                }
                item.put("words", words);
                lines.put(item);
            }
        }
        return lines;
    }

    private void finishPhoto(String id, String text, String message) {
        if (isDestroyed() || isFinishing()) {
            deletePhoto(id);
            return;
        }
        discardDraft("");
        draftPhoto = id;
        photoResult(id, text, message);
    }

    private void writeReport(Uri uri, String rows) {
        files.execute(() -> {
            try (OutputStream output = getContentResolver().openOutputStream(uri, "wt")) {
                if (output == null) throw new IOException();
                JSONObject report = new JSONObject(rows);
                InvoiceReport.write(output, report.getJSONArray("columns"), report.getJSONArray("rows"),
                        report.getJSONArray("totals"), report.optString("from"), report.optString("to"));
                notifyWeb("Raport Word został zapisany.");
            } catch (Exception e) {
                notifyWeb("Nie udało się zapisać raportu.");
            }
        });
    }

    private synchronized void discardDraft(String keep) {
        String id = draftPhoto;
        draftPhoto = "";
        if (!id.equals(keep)) deletePhoto(id);
    }

    private void deletePhoto(String id) { if (isUuid(id)) photoFile(id).delete(); }

    private File photoFile(String id) { return new File(new File(getFilesDir(), "photos"), id + ".jpg"); }

    private Uri uriFor(File file) {
        return FileProvider.getUriForFile(this, getPackageName() + ".documents", file);
    }

    private static boolean isUuid(String value) {
        return value != null && value.matches("[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}");
    }

    private static String error(String message) { return "{\"error\":" + JSONObject.quote(message) + "}"; }

    private void photoResult(String id, String text, String message) {
        callWeb("photoResult", id, text, message);
    }

    private void notifyWeb(String message) { callWeb("notifyUser", message); }

    private void callWeb(String function, String... arguments) {
        JSONArray args = new JSONArray();
        for (String arg : arguments) args.put(arg);
        runOnUiThread(() -> {
            if (!isDestroyed() && !isFinishing()) {
                web.evaluateJavascript("window." + function + ".apply(null," + args + ")", null);
            }
        });
    }

    @Override protected void onDestroy() {
        discardDraft("");
        if (recognizer != null) recognizer.close();
        files.shutdown();
        web.destroy();
        store.close();
        super.onDestroy();
    }
}
