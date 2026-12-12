package pl.ag.rozliczeniarolne;

import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import android.database.sqlite.SQLiteOpenHelper;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

final class EntryStore extends SQLiteOpenHelper {
    EntryStore(Context context) {
        super(context, "rolne.db", null, 2);
    }

    @Override public void onCreate(SQLiteDatabase db) {
        db.execSQL("CREATE TABLE entries (id TEXT PRIMARY KEY NOT NULL, date TEXT NOT NULL, data TEXT NOT NULL)");
        db.execSQL("CREATE INDEX entries_date ON entries(date DESC)");
        createSettingsTable(db);
    }

    @Override public void onUpgrade(SQLiteDatabase db, int oldVersion, int newVersion) {
        if (oldVersion < 2) createSettingsTable(db);
    }

    private void createSettingsTable(SQLiteDatabase db) {
        db.execSQL("CREATE TABLE configuration (id INTEGER PRIMARY KEY CHECK(id=1), data TEXT NOT NULL)");
    }

    String settings(String legacy) {
        try (Cursor cursor = getReadableDatabase().rawQuery("SELECT data FROM configuration WHERE id=1", null)) {
            return cursor.moveToFirst() ? cursor.getString(0) : legacy;
        }
    }

    void saveSettings(String json) {
        saveSettings(getWritableDatabase(), json);
    }

    private void saveSettings(SQLiteDatabase db, String json) {
        ContentValues values = new ContentValues();
        values.put("id", 1);
        values.put("data", json);
        db.replaceOrThrow("configuration", null, values);
    }

    void renameCategory(JSONArray matchingEntries, String name, String configuration) throws JSONException {
        SQLiteDatabase db = getWritableDatabase();
        db.beginTransaction();
        try {
            for (int index = 0; index < matchingEntries.length(); index++) {
                JSONObject expected = matchingEntries.getJSONObject(index);
                String id = expected.getString("id");
                JSONObject entry = readEntry(db, id);
                if (entry == null || !expected.getString("group").equals(entry.optString("group"))) {
                    throw new IllegalStateException("Pozycja zmieniła się przed zapisem");
                }
                entry.put("group", name);
                ContentValues values = new ContentValues();
                values.put("data", entry.toString());
                db.update("entries", values, "id=?", new String[]{id});
            }
            saveSettings(db, configuration);
            db.setTransactionSuccessful();
        } finally {
            db.endTransaction();
        }
    }

    JSONArray list() throws JSONException {
        JSONArray entries = new JSONArray();
        try (Cursor cursor = getReadableDatabase().rawQuery(
                "SELECT data FROM entries ORDER BY date DESC, rowid DESC", null)) {
            while (cursor.moveToNext()) entries.put(new JSONObject(cursor.getString(0)));
        }
        return entries;
    }

    String photoFor(String id) throws JSONException {
        JSONObject entry = readEntry(getReadableDatabase(), id);
        return entry == null ? "" : entry.optString("photo");
    }

    private JSONObject readEntry(SQLiteDatabase db, String id) throws JSONException {
        try (Cursor cursor = db.query("entries", new String[]{"data"},
                "id=?", new String[]{id}, null, null, null)) {
            return cursor.moveToFirst() ? new JSONObject(cursor.getString(0)) : null;
        }
    }

    void save(JSONObject entry) throws JSONException {
        ContentValues values = new ContentValues();
        values.put("id", entry.getString("id"));
        values.put("date", entry.getString("date"));
        values.put("data", entry.toString());
        getWritableDatabase().replaceOrThrow("entries", null, values);
    }

    void delete(String id) {
        getWritableDatabase().delete("entries", "id=?", new String[]{id});
    }
}
