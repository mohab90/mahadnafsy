'use strict';

// How a «إعادة» payment is known again (lib/courseRetake.js): its note says so, in the words the server writes. A course retaken while the client holds
// it through a track is that course's own money (half the course's price), not more paid on the track — the client's money lines read this mark.

const RETAKE_PERCENT_OFF = 50;
const retakeNote = ({ track, half, currency }) => `إعادة ${track ? 'مسار' : 'كورس'} بخصم ${RETAKE_PERCENT_OFF}% (سعر الإعادة ${half} ${currency})`;
const RETAKE_NOTE_PATTERN = /إعادة (كورس|مسار) بخصم \d+% \(سعر الإعادة/;
const isRetakePayment = payment => RETAKE_NOTE_PATTERN.test(String(payment?.note || ''));

module.exports = { RETAKE_PERCENT_OFF, retakeNote, isRetakePayment };
