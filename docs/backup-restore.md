# Backup and restore

Staging recovery covers the PostgreSQL database and both private document buckets. A database dump without the objects leaves document rows pointing at missing files. An object copy without the database leaves files that no authorized request can find.

Do not restore into the hosted development database. Restore into a new, empty staging database. Do not print connection strings or document numbers in the restore log.

## What to copy

| Piece | Where it lives | How to copy it |
| --- | --- | --- |
| PostgreSQL | schema `app`, including journals, holds, receipts, remittances, and `customer_documents` | `pg_dump --format=custom --no-owner` |
| Quarantine objects | private bucket `customer-documents-quarantine` | copy the object keys, not a public URL |
| Final objects | private bucket `customer-documents-final` | copy the object keys, not a public URL |

The buckets are private. There is no public object URL to archive. The database stores an opaque 32-character key and the bucket name `quarantine` or `final`. The backup directory uses those bucket names as folders and the object key as the file name.

Take the dump and the object copy from the same moment. A document row written after the dump, or an object written after the copy, will not match.

## Restore into a clean staging environment

1. Create an empty database. Do not point this URL at the hosted project.
2. `pg_restore --no-owner --dbname` that empty database from the custom dump.
3. Place the object folders into the staging object store under the same bucket names and keys. Start from an empty pair of folders so a file left from another test cannot satisfy a restored row.
4. Apply nothing further. The dump already contains the migrations that were deployed when the backup was taken.

Confirm one restored row from each bucket:

```sql
SELECT id, storage_bucket, object_key, byte_size, scan_status
FROM app.customer_documents
ORDER BY storage_bucket;
```

For each row, the file at `<bucket>/<object_key>` exists and its length is `byte_size`. A `final` row is `CLEAN`. A quarantine row is not served as a preview. This check does not print `document_number`.

`scripts/staging-restore.ps1` performs that proof on a disposable local cluster and then deletes the cluster. It is the staging demonstration, not a hosted restore.

## After a real staging restore

- Run `GET /reconciliation/books` as platform finance. Investigate a non-zero finding before any new transfer is committed.
- Run `GET /monitoring/signals`. Unresolved submissions stay unresolved. Do not dispatch them again just because the process restarted.
- Read one restored document through the API as a document reviewer. The response is `Cache-Control: no-store`. An operator who can see the customer still cannot read the file.
