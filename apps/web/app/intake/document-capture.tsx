"use client";

import { useEffect, useRef, useState } from "react";
import { apiBaseUrl } from "../lib/api";
import { entryPreview } from "../ui/preview-principals";
import { prepareCapturePhoto } from "./capture-photo";

type Rule = { documentType: string; requirement: string; sides: "FRONT" | "FRONT_AND_BACK" };
type Slot = { captureId: string; documentType: string; side: "FRONT" | "BACK"; quality: string; feedback: string | null };
type Suggestion = { fieldKey: string; value: string | null; confidence: string; corrected: boolean; nameReview?: boolean };
type Review = { rules: Rule[]; slots: Slot[]; suggestions: Suggestion[]; needsOperatorReview: boolean };

type CaptureProps = {
  intakeToken?: string;
  operatorToken?: string;
  membershipId?: string;
  intakeId?: string;
  cameraOnly?: boolean;
  filesOnly?: boolean;
  plain?: boolean;
  onReview?: (review: Review) => void;
  onUploaded?: (review: Review) => void;
  onCapturePreview?: (preview: { documentType: string; side: "FRONT" | "BACK"; url: string }) => void;
};

export function DocumentCapture(props: CaptureProps) {
  const [review, setReview] = useState<Review | null>(null);
  const [previews, setPreviews] = useState<Record<string, string>>({});
  const [files, setFiles] = useState<Record<string, File>>({});
  const [feedback, setFeedback] = useState("");
  const [pending, setPending] = useState(false);
  const uploadLock = useRef(false);
  const reviewGeneration = useRef(0);

  function headers(): Record<string, string> {
    if (props.intakeToken) {
      return { "x-intake-token": props.intakeToken };
    }
    return { authorization: `Bearer ${props.operatorToken ?? ""}`, "x-membership-id": props.membershipId ?? "" };
  }

  function reviewPath(): string {
    return props.intakeToken ? "/intake-links/review" : `/customer-intakes/${props.intakeId}/review`;
  }

  function capturePath(): string {
    return props.intakeToken ? "/intake-links/captures" : `/customer-intakes/${props.intakeId}/captures`;
  }

  async function load(): Promise<void> {
    if (!props.intakeToken && !props.intakeId) {
      return;
    }
    const generation = reviewGeneration.current;
    let response: Response;
    try {
      response = await fetch(`${apiBaseUrl()}${reviewPath()}`, { headers: headers(), cache: "no-store" });
    } catch {
      return;
    }
    if (!response.ok || generation !== reviewGeneration.current) {
      return;
    }
    const body = (await response.json()) as Review;
    if (generation !== reviewGeneration.current) {
      return;
    }
    setReview(body);
    props.onReview?.(body);
  }

  useEffect(() => {
    void load();
  }, [props.intakeToken, props.intakeId, props.operatorToken]);

  async function upload(rule: Rule, side: "FRONT" | "BACK", file: File): Promise<void> {
    if (uploadLock.current) {
      return;
    }
    uploadLock.current = true;
    reviewGeneration.current += 1;
    const generation = reviewGeneration.current;
    setPending(true);
    setFeedback("");
    let ready = file;
    try {
      const prepared = await prepareCapturePhoto(file);
      if ("error" in prepared) {
        setFeedback(prepared.error);
        uploadLock.current = false;
        setPending(false);
        return;
      }
      ready = prepared.file;
    } catch {
      setFeedback("Retry the upload.");
      uploadLock.current = false;
      setPending(false);
      return;
    }
    if (generation !== reviewGeneration.current) {
      uploadLock.current = false;
      setPending(false);
      return;
    }
    const key = `${rule.documentType}-${side}`;
    const previewUrl = URL.createObjectURL(ready);
    setFiles((current) => ({ ...current, [key]: ready }));
    setPreviews((current) => {
      const previous = current[key];
      if (previous) {
        URL.revokeObjectURL(previous);
      }
      return { ...current, [key]: previewUrl };
    });
    props.onCapturePreview?.({ documentType: rule.documentType, side, url: previewUrl });
    const contentType = ready.type === "image/png" ? "image/png" : ready.type === "application/pdf" ? "application/pdf" : "image/jpeg";
    const opened = await fetch(`${apiBaseUrl()}${capturePath()}`, {
      method: "POST",
      headers: { ...headers(), "content-type": "application/json" },
      body: JSON.stringify({ documentType: rule.documentType, side, contentType, byteSize: ready.size }),
      cache: "no-store",
    });
    if (!opened.ok) {
      setFeedback(opened.status === 413 ? "This picture is too large. Take it again." : "Retry the upload.");
      uploadLock.current = false;
      setPending(false);
      return;
    }
    const created = (await opened.json()) as { captureId: string };
    const stored = await fetch(`${apiBaseUrl()}${capturePath()}/${created.captureId}`, {
      method: "PUT",
      headers: { ...headers(), "content-type": contentType },
      body: ready,
      cache: "no-store",
    });
    uploadLock.current = false;
    setPending(false);
    if (generation !== reviewGeneration.current) {
      return;
    }
    if (!stored.ok) {
      const failed = await stored.json().catch(() => null) as { feedback?: string } | null;
      setFeedback(stored.status === 413 ? "This picture is too large. Take it again." : failed?.feedback ?? "Retry the upload.");
      return;
    }
    const body = (await stored.json()) as Review;
    setReview(body);
    props.onReview?.(body);
    props.onUploaded?.(body);
    const message = body.slots.find((slot) => slot.feedback)?.feedback;
    setFeedback(message ?? "");
  }

  const rules = review?.rules ?? [];
  const previewCamera = props.cameraOnly && entryPreview && !props.intakeToken && rules.length === 0;

  function fillPreviewPhoto(): void {
    const sample: Review = {
      rules: [],
      slots: [],
      suggestions: [
        { fieldKey: "given_names", value: "Amina", confidence: "high", corrected: false },
        { fieldKey: "surname", value: "Hassan", confidence: "high", corrected: false },
        { fieldKey: "date_of_birth", value: "1992-01-20", confidence: "high", corrected: false },
      ],
      needsOperatorReview: false,
    };
    setReview(sample);
    props.onReview?.(sample);
    props.onUploaded?.(sample);
  }

  return (
    <section data-capture={props.cameraOnly ? "camera" : "desk"} className={props.filesOnly ? "capture-file" : undefined}>
      {props.plain || props.filesOnly ? null : <h2>{props.cameraOnly ? "Take a picture" : "Document"}</h2>}
      {pending ? <p className="ui-loading" role="status">Saving the document.</p> : null}
      {props.cameraOnly && !props.plain ? <p>A readable picture fills the name and date of birth. Check the spelling before you send.</p> : null}
      {previewCamera ? (
        <label className="camera-capture">
          Take a picture
          <input
            type="file"
            accept="image/*"
            capture="environment"
                    onChange={(event) => {
                      const file = event.target.files?.[0];
                      event.currentTarget.value = "";
                      if (file) {
                        fillPreviewPhoto();
                      }
                    }}
          />
        </label>
      ) : null}
      {rules.map((rule) => {
        const sides: Array<"FRONT" | "BACK"> = rule.sides === "FRONT_AND_BACK" ? ["FRONT", "BACK"] : ["FRONT"];
        return sides.map((side) => {
          const key = `${rule.documentType}-${side}`;
          const slot = review?.slots.find((item) => item.documentType === rule.documentType && item.side === side);
          return (
            <div key={key} className={props.filesOnly ? "capture-file-row" : undefined}>
              {props.plain || props.filesOnly ? null : <p>{rule.documentType} · {side === "FRONT" ? "Front" : "Back"}{rule.requirement === "REQUIRED" ? " · Required" : ""}</p>}
              {props.plain && rule.sides === "FRONT_AND_BACK" ? <p>{side === "FRONT" ? "Front" : "Back"}</p> : null}
              {previews[key] && !previews[key].endsWith(".pdf") ? <img src={previews[key]} alt="" /> : null}
              {props.cameraOnly ? (
                <label className="camera-capture">
                  Take a picture
                  <input
                    type="file"
                    accept="image/*"
                    capture="environment"
                    disabled={pending}
                    onChange={(event) => {
                      const file = event.target.files?.[0];
                      event.currentTarget.value = "";
                      if (file) {
                        void upload(rule, side, file);
                      }
                    }}
                  />
                </label>
              ) : (
                <>
                  {props.filesOnly ? null : (
                    <label>
                      Phone camera
                      <input
                        type="file"
                        accept="image/*"
                        capture="environment"
                        disabled={pending}
                        onChange={(event) => {
                          const file = event.target.files?.[0];
                          if (file) {
                            void upload(rule, side, file);
                          }
                        }}
                      />
                    </label>
                  )}
                  <label className={props.filesOnly ? "capture-file-pick" : undefined}>
                    {props.filesOnly ? "File" : "Upload a file"}
                    <input
                      type="file"
                      accept="image/jpeg,image/png,application/pdf"
                      disabled={pending}
                      onChange={(event) => {
                        const file = event.target.files?.[0];
                        if (file) {
                          void upload(rule, side, file);
                        }
                      }}
                    />
                  </label>
                </>
              )}
              {files[key] ? (
                <button type="button" className={pending ? "is-pending" : undefined} disabled={pending} aria-busy={pending || undefined} onClick={() => void upload(rule, side, files[key] as File)}>
                  {pending ? "Saving..." : "Retry"}
                </button>
              ) : null}
              {previews[key] ? (
                <button
                  type="button"
                  onClick={() => {
                    setPreviews((current) => {
                      const next = { ...current };
                      delete next[key];
                      return next;
                    });
                    setFiles((current) => {
                      const next = { ...current };
                      delete next[key];
                      return next;
                    });
                  }}
                >
                  Retake
                </button>
              ) : null}
              {slot?.quality === "BLURRY" ? <p>image blurry</p> : null}
              {slot?.quality === "UNSUPPORTED" || slot?.quality === "FAILED" ? <p>{props.plain ? "The document could not be read. Take the picture again." : "Enter the details yourself. Another photo is not required."}</p> : null}
            </div>
          );
        });
      })}
      {feedback ? <p>{feedback}</p> : null}
      {review?.needsOperatorReview && !props.plain ? <p>This intake is waiting for operator review.</p> : null}
    </section>
  );
}
