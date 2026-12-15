// Settings live in this browser's localStorage on your phone only.

export const DEFAULT_TEMPLATE = `SUBJECTIVE
- Presenting complaint (area, side, onset, mechanism, duration)
- Pain (0-10 now / at worst, type, aggravating and easing factors, 24h pattern)
- Sport / activity, training load, recent changes, goals and upcoming events
- Relevant history (previous injuries, surgery, medical conditions, medication)
- Red flags / contraindications screened (state what was asked; write "Not recorded" if not discussed)

OBJECTIVE
- Observation / posture
- Range of motion (active / passive, with findings)
- Palpation findings (tone, trigger points, tenderness, tissue quality)
- Special / functional tests and results

TREATMENT
- Areas treated
- Techniques used (e.g. effleurage, petrissage, STR, MET, trigger point, myofascial release, stretching)
- Pressure / depth, medium used, duration
- Client response during and after treatment

ASSESSMENT
- My clinical impression / working hypothesis (only as I stated it)

PLAN
- Aftercare advice given
- Home exercises / stretches given (with dosage if stated)
- Follow-up / rebooking, referral if any`;

const DEFAULTS = {
  openaiKey: "",
  anthropicKey: "",
  noteModel: "claude-opus-5-5",
  therapistName: "",
  clinicName: "",
  template: DEFAULT_TEMPLATE,
  extraInstructions: "",
  usdToGbp: 0.75,
};

const KEY = "clinic-scribe-settings";

export function getSettings() {
  try {
    return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) || "{}") };
  } catch {
    return { ...DEFAULTS };
  }
}

export function saveSettings(patch) {
  const next = { ...getSettings(), ...patch };
  localStorage.setItem(KEY, JSON.stringify(next));
  return next;
}

export function resetTemplate() {
  return saveSettings({ template: DEFAULT_TEMPLATE });
}
