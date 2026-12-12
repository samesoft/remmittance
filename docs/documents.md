# Customer documents

Customer files are private. Permission to see a profile, a mobile number, or a transfer does not include permission to open a file. A replacement is a new row. The previous row stays.

## Buckets

Two private buckets:

- `customer-documents-quarantine` holds every upload until it is promoted
- `customer-documents-final` holds a file only after the bytes, the type, and a clean scan have been accepted

Both buckets are private. There is no anonymous or authenticated Storage policy that returns an object. The service role stays on the API. The API does not build a public URL. A direct request for either bucket is denied, including when the caller knows the object key.

Object keys are 32 lowercase hex characters generated in the database. They are not file names, customer ids, or document numbers. The HTTP API does not return the key, the bucket, the sha256, or the stored file name.

## Permissions

| Action | Who |
| --- | --- |
| Upload | An active operator who is serving that customer, through an approved verification session or a qualifying send or payout participation. The operator who can pay one `PAYOUT_PENDING` transfer may also record a document for that transfer's receiver. Opening the payout screen does not store the file. The sending operator does not receive it |
| Metadata | That same operator, with a masked document number, or a document reviewer of the same tenant. Reviewer metadata adds byte size and content type. A platform administrator or a platform compliance user can list the same record from the customer report: type, country, dates, masked number, scan, review, recorded legal name, and whether it is the active document. That list does not add byte size, content type, or the file |
| File read | A document reviewer of that tenant, or a platform compliance user for any company, and only when the scan is `CLEAN`, the bucket is `final`, and the review is not `REJECTED`. A platform administrator does not receive the file |
| Review | A document reviewer of that tenant, or a platform compliance user, and only after the file is clean and in the final bucket |
| Replacement | The serving operator, or an active platform compliance user for any company. The new row points at the active document and gets a new key and a new upload grant. A platform administrator does not upload the file |

Anyone else, including an anonymous caller, another tenant, or the serving operator, receives no file. A missing permission is `404` for a signed-in caller and `401` for an anonymous caller. A profile response does not include documents.

## Upload grant

Opening an upload creates one document row and one grant. The grant expires two minutes after it is created. The raw token is returned once. The database stores only its sha256. The token works for that one object key, for the operator who opened it, and only before it is used or expires. A second use, an expired grant, or a different actor looks the same as a missing grant.

The upload is accepted only when all of these are true:

- the byte length equals the declared size and is at most 10 MiB
- the magic bytes are PDF (`%PDF-`), JPEG (`FF D8 FF`), or PNG, and they match the declared content type
- the scanner returns `clean`

A type or size mismatch is not promoted. A scanner result of `rejected` stays in quarantine with scan status `REJECTED`. If the scanner is unavailable, the bytes stay in quarantine with scan status `PENDING` and cannot be previewed. `DOCUMENT_SCANNER=fake` is refused when `NODE_ENV` is `production`. Tests inject the scanner. The default is `off`, which leaves new uploads quarantined.

Promotion copies the object into the final bucket and then sets the scan to `CLEAN`. The file route streams that final object. Every read authenticates the caller and checks this customer and this document again. The response uses `Cache-Control: no-store`. The download name is `document.pdf`, `document.jpg`, or `document.png`.

## Review, replacement, and audit

A review is `APPROVED` or `REJECTED`. A rejected review cannot be previewed. A customer has one active document. A replacement leaves the earlier version in place and links the new row with `previous_document_id`. The new row becomes the active document only after a clean scan in the final bucket. A rejected scan does not replace the active document. A rejected review clears that active flag and restores the newest earlier clean document that was not rejected, when one exists.

The payout desk stores the given name, optional middle name, and family name read from the document the receiver presents. Those parts are copied onto the customer only when that row becomes the customer's first active document and the recorded legal name contains a space. A legal name with no space is not copied. A later active document does not copy a new name. The transfer receipt keeps the names stored at commit. The sending desk is told only whether an active document exists.

Successful reads and reviews write `audit_events` rows. The metadata is empty for a read and `{ "decision": "APPROVED" }` or `{ "decision": "REJECTED" }` for a review. Those rows do not contain the file, the document number, or the object key. Denied reads are not audited. Logs do not contain file bytes, storage credentials, or full document numbers.

`app_runtime` cannot change a document or a grant unless a document function has opened the write. The functions are the path that stores bytes, applies a scan, and records a review.

Intake capture uses the same private quarantine bucket. A phone camera or a file upload fills only the sides required by the published form. The file is checked for size, magic bytes, and a clean scan before extraction. When `DOCUMENT_EXTRACTION` is `openai`, the API sends that photo to OpenAI to read the name and date of birth. The API key stays in the server environment. Extracted names, dates, and document numbers stay suggestions until the person confirms the first and last names. An ambiguous date is not stored. Extraction does not approve a document, pass KYC, or change an existing customer. A failed or unsupported read can be typed by hand and sent for operator review. Logs do not include the image, the raw text, the document number, the API key, or the extracted name.

Abandoned intake photos are not kept indefinitely. A rejected scan, a rejected intake, and an expired draft set `retain_until` to 14 days. After that, the owning operator’s purge deletes the quarantine object and clears unconfirmed extraction text. Approval copies an accepted clean capture into `customer-documents-final` and drops the quarantine copy. The file route remains limited to a document reviewer, a clean scan, the final bucket, and a review that is not rejected. Approval does not grant that read.

Agent evidence uses the same private buckets, size limit, magic-byte check, quarantine, and clean-scan promotion. The rows live in `agent_documents`, and the read check is the agent legal reviewer for that tenant. A customer document reviewer, an operator, and another tenant do not receive the file. The response has no public URL, object key, or stored file name. A replacement is a new row. The previous row stays.

## Agent Excel import

A platform administrator can upload a main-agent workbook. A main-agent administrator can upload a sub-agent workbook for the active main agent. The API keeps the workbook only so the same validated batch can be confirmed. Confirmation writes the drafts and then clears the workbook bytes. The row-error report is built from the batch rows, with every user-supplied value stored as text.

`agent_import_batches.retain_until` is 7 days after validation. A purge deletes the batch, its row payloads, and any remaining workbook bytes. After that, the error report is no longer available. Audit events record who confirmed the import, when, which workspace, and which agent ids were created. They do not contain registration numbers or spreadsheet rows.
