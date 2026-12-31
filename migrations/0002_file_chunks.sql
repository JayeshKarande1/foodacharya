-- Chunked file storage in D1 so no external/card-gated object storage is required

CREATE TABLE IF NOT EXISTS pack_item_chunks (
  item_id TEXT NOT NULL REFERENCES pack_items(id) ON DELETE CASCADE,
  chunk_index INTEGER NOT NULL,
  data BLOB NOT NULL,
  PRIMARY KEY (item_id, chunk_index)
);
