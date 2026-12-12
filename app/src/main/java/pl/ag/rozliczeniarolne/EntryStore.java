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
        super(context, "rolne.db", null, 1);
    }

    @Override public void onCreate(SQLiteDatabase db) {
        db.execSQL("CREATE TABLE entries (id TEXT PRIMARY KEY NOT NULL, date TEXT NOT NULL, data TEXT NOT NULL)");
        db.execSQL("CREATE INDEX entries_date ON entries(date DESC)");
    }

    @Override public void onUpgrade(SQLiteDatabase db, int oldVersion, int newVersion) {
        throw new IllegalStateException("Brak migracji bazy danych");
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
        try (Cursor cursor = getReadableDatabase().query("entries", new String[]{"data"},
                "id=?", new String[]{id}, null, null, null)) {
            return cursor.moveToFirst() ? new JSONObject(cursor.getString(0)).optString("photo") : "";
        }
    }

    void save(JSONObject entry) throws JSONException {
        ContentValues values = new ContentValues();
        values.put("id", entry.getString("id"));
        values.put("date", entry.getString("date"));
        values.put("data", entry.toString());
        getWritableDatabase().insertWithOnConflict("entries", null, values, SQLiteDatabase.CONFLICT_REPLACE);
    }

    void delete(String id) {
        getWritableDatabase().delete("entries", "id=?", new String[]{id});
    }
}
