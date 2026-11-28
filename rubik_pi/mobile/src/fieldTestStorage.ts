import { openDatabaseAsync, type SQLiteDatabase } from 'expo-sqlite';
import type { FieldTestPhoto, FieldTestRecord, FieldTestSession, FieldTestSessionPage } from './fieldCapture';

let database: Promise<SQLiteDatabase> | undefined;

function openRecords() {
  database ??= openDatabaseAsync('field-test-records.db').then(async db => {
    try {
      await db.execAsync(`CREATE TABLE IF NOT EXISTS saved_test_records (
        id TEXT PRIMARY KEY NOT NULL, metadata TEXT NOT NULL, jpeg_base64 TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS saved_test_records_by_session
        ON saved_test_records (json_extract(metadata, '$.session_id'));`);
      return db;
    } catch (error) {
      await db.closeAsync();
      throw error;
    }
  }).catch(error => {
    database = undefined;
    throw error;
  });
  return database;
}

const pageSize = 24;

export async function getSavedFieldTestSessions(before: number | null): Promise<FieldTestSessionPage> {
  const db = await openRecords();
  const rows = await db.getAllAsync<FieldTestSession>(`SELECT json_extract(metadata, '$.session_id') AS session_id,
    min(json_extract(metadata, '$.board_id')) AS board_id,
    coalesce(min(json_extract(metadata, '$.capture_kind')), 'test') AS capture_kind,
    min(json_extract(metadata, '$.captured_at_ms')) AS first_captured_at_ms,
    max(json_extract(metadata, '$.captured_at_ms')) AS last_captured_at_ms,
    count(*) AS photo_count, count(json_extract(metadata, '$.location.latitude')) AS located_count,
    max(rowid) AS last_sequence FROM saved_test_records
    GROUP BY json_extract(metadata, '$.session_id') HAVING max(rowid) < ?
    ORDER BY last_sequence DESC LIMIT ?`, before ?? Number.MAX_SAFE_INTEGER, pageSize + 1);
  return {
    sessions: rows.slice(0, pageSize),
    next_before: rows.length > pageSize ? rows[pageSize - 1].last_sequence : null,
  };
}

export async function getSavedFieldTestSessionRecords(sessionId: string): Promise<FieldTestRecord[]> {
  const db = await openRecords();
  const rows = await db.getAllAsync<{ metadata: string }>(`SELECT metadata FROM saved_test_records
    WHERE json_extract(metadata, '$.session_id') = ? ORDER BY rowid`, sessionId);
  return rows.map(row => JSON.parse(row.metadata) as FieldTestRecord);
}

export async function getSavedFieldTestPhoto(id: string): Promise<FieldTestPhoto | null> {
  const db = await openRecords();
  const row = await db.getFirstAsync<{ metadata: string; jpeg_base64: string }>(
    'SELECT metadata, jpeg_base64 FROM saved_test_records WHERE id = ?', id);
  return row ? { ...JSON.parse(row.metadata) as FieldTestRecord, jpeg_base64: row.jpeg_base64 } : null;
}

export async function saveFieldTestPhoto(photo: FieldTestPhoto) {
  const db = await openRecords();
  const { jpeg_base64, ...metadata } = photo;
  await db.runAsync(`INSERT INTO saved_test_records (id, metadata, jpeg_base64) VALUES (?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET metadata = excluded.metadata, jpeg_base64 = excluded.jpeg_base64`,
    metadata.id, JSON.stringify(metadata), jpeg_base64);
}
