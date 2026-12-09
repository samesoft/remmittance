"use client";

type GivenNameFieldProps = {
  label?: string;
  value: string;
  suggested: string;
  needsReview: boolean;
  confirmed: boolean;
  cropUrl: string | null;
  allowCrop: boolean;
  onValue: (value: string, confirmed: boolean) => void;
  onConfirm: (confirmed: boolean) => void;
};

export function GivenNameField(props: GivenNameFieldProps) {
  const mismatch = props.needsReview && !props.confirmed;
  return (
    <div className={mismatch ? "given-name-confirm is-mismatch" : "given-name-confirm"}>
      <label>
        {props.label ?? "First name"}
        <input
          value={props.value}
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="off"
          spellCheck={false}
          aria-invalid={mismatch || undefined}
          onChange={(event) => {
            const next = event.target.value;
            const corrected = next.trim() !== props.suggested.trim();
            props.onValue(next, props.confirmed || corrected);
          }}
        />
      </label>
      {props.allowCrop && props.cropUrl ? (
        <img className="given-name-crop" alt="Given names printed on the document" src={props.cropUrl} />
      ) : null}
      {props.needsReview ? (
        <label className="given-name-ack">
          <input
            type="checkbox"
            checked={props.confirmed}
            onChange={(event) => props.onConfirm(event.target.checked)}
          />
          I checked this first name against the document
        </label>
      ) : null}
    </div>
  );
}
