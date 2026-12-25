// 2026-12-25 只讀盤點所得資料，亦可用環境變數覆寫位元組數。
const contentBytes = Number(process.env.CONTENT_BYTES || 20420122);
const overviewBytes = Number(process.env.OVERVIEW_BYTES || 102877);
const notes = 134;
const ticks = 24 * 60;
const socialReads = 2074;
const claims = 1032;
const beforeRequests = ticks + socialReads + claims;
const fullEstimate = contentBytes + overviewBytes + notes * 11;
console.log(JSON.stringify({
  assumptions: {
    idle: true, ticksPerDay: ticks, observedSocialReads: socialReads, observedClaims: claims,
    httpPerTick: 1, illustrativeBytesPerRequest: 1024,
    contentBytes, overviewBytes, notes,
    fullJsonExcludesExtraEscaping: true, updatedNotes: 0,
  },
  pipeline: {
    beforeExternalRequests: beforeRequests, afterExternalRequests: 0,
    internalChecksBefore: ticks, internalChecksAfter: ticks,
    illustrativeBeforeBytes: beforeRequests * 1024,
    emptyJsonReadBodiesBytes: (socialReads + claims) * 2,
  },
  import: {
    beforeListRequests: 1, afterListRequests: 1,
    estimatedBeforeListBytes: fullEstimate, afterListBytes: overviewBytes,
    estimatedSavedBytes: fullEstimate - overviewBytes,
    perUpdatedNoteExtraReads: 1,
  },
}, null, 2));
