import { useState } from "react";

// The AI's clarifying questions about the user's request: each with ready answers to click
// (no typing). The AI writes them in the request's language; this page's own words follow it
// too (Vietnamese when the request is, else English), so the page reads in one language.

const VI = /[ăâđêôơưạảấầẩẫậắằẳẵặẹẻẽếềểễệỉịọỏốồổỗộớờởỡợụủứừửữựỳỵỷỹ]/i;
const TEXT = {
  en: { title: "A few questions first", lead: "Your request can be read in more than one way. Pick what you mean:", go: "Continue", skip: "Skip — let AI decide", left: (n) => `${n} left to answer` },
  vi: { title: "Cho mình hỏi thêm một chút", lead: "Yêu cầu của bạn có thể hiểu theo nhiều cách. Hãy chọn ý bạn muốn:", go: "Tiếp tục", skip: "Bỏ qua — để AI tự chọn", left: (n) => `Còn ${n} câu chưa chọn` },
};

export default function Questions({ request, questions, onSubmit, onSkip }) {
  const t = VI.test(request || "") || questions.some((q) => VI.test(q.question)) ? TEXT.vi : TEXT.en;
  const [picked, setPicked] = useState({}); // id → option
  const left = questions.filter((q) => picked[q.id] === undefined).length;

  return (
    <div style={{ maxWidth: 720, padding: "20px 22px", borderRadius: 14, border: "1px solid var(--accent-border)", background: "var(--bg-surface)", animation: "fadeUp .3s ease both" }}>
      <h3 style={{ fontSize: 17, fontWeight: 700, marginBottom: 4 }}>{t.title}</h3>
      <p style={{ fontSize: 13, color: "var(--text-muted)", marginBottom: 18, lineHeight: 1.6 }}>{t.lead}</p>

      {questions.map((q, qi) => (
        <div key={q.id} style={{ marginBottom: 18 }}>
          <div style={{ fontSize: 14, fontWeight: 600, marginBottom: 8, lineHeight: 1.5 }}>{qi + 1}. {q.question}</div>
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            {q.options.map((o, oi) => {
              const on = picked[q.id] === o;
              return (
                <button key={oi} onClick={() => setPicked((p) => ({ ...p, [q.id]: o }))}
                  style={{ display: "flex", alignItems: "flex-start", gap: 10, textAlign: "left", padding: "9px 12px", borderRadius: 10, cursor: "pointer", fontFamily: "var(--font-display)",
                    border: `1px solid ${on ? "var(--accent)" : "var(--border)"}`, background: on ? "var(--accent-dim)" : "var(--bg-card)", color: "var(--text)" }}>
                  <span style={{ flexShrink: 0, width: 22, height: 22, borderRadius: 6, display: "grid", placeItems: "center", fontSize: 12, fontWeight: 700,
                    background: on ? "var(--accent)" : "var(--bg)", color: on ? "#fff" : "var(--text-muted)", border: on ? "none" : "1px solid var(--border)" }}>
                    {String.fromCharCode(65 + oi)}
                  </span>
                  <span style={{ fontSize: 13, lineHeight: 1.55, paddingTop: 1 }}>{o}</span>
                </button>
              );
            })}
          </div>
        </div>
      ))}

      <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
        <button disabled={left > 0} onClick={() => onSubmit(questions.map((q) => ({ question: q.question, answer: picked[q.id] })))}
          style={{ fontSize: 13, padding: "9px 18px", borderRadius: 9, border: "none", background: "var(--accent)", color: "#fff", fontFamily: "var(--font-display)",
            cursor: left ? "default" : "pointer", opacity: left ? 0.5 : 1 }}>
          {t.go}
        </button>
        <button onClick={onSkip} style={{ fontSize: 12, padding: "8px 14px", borderRadius: 9, border: "1px solid var(--border)", background: "none", color: "var(--text-muted)", cursor: "pointer", fontFamily: "var(--font-display)" }}>
          {t.skip}
        </button>
        {left > 0 && <span style={{ fontSize: 12, color: "var(--text-muted)" }}>{t.left(left)}</span>}
      </div>
    </div>
  );
}
