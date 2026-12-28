// Decides which language the customer just used, and whether they are
// interrupting Aria or only making listening noises.
import type { Language } from '../../shared/types.ts';

const DEVANAGARI = /[\u0900-\u097F]/;
const words = (text: string) => text.toLowerCase().match(/[\u0900-\u097F]+|[a-z']+/g) ?? [];

// Hindi words people type or that speech-to-text writes in Latin letters.
// Words that are also English (do, main, par, hum, ho) are left out on purpose.
const ROMAN_HINDI = new Set(
  `mera meri mere mujhe mujhko aap aapka aapki kya kyu kyun kab kahan kaha kaise kitna kitne kitni hai hain
  tha thi hoga hogi raha rahi rahe karo karna karni kar kardo kijiye dijiye diya chahiye nahi nahin haan haanji ji
  acha accha theek thik bilkul abhi aur lekin magar se ko ka ki ke wala wali yeh ye woh wo bhai batao bataiye
  bolo boliye ruko suno namaste shukriya dhanyavaad paisa paise wapas toota tuta mila aaya gaya saman`.split(/\s+/),
);

// Latin words that say nothing about the language: common in plain Hindi speech,
// or part of reading out an ID ("order ID 106 and digits 2468").
const NEUTRAL = new Set(
  `ord order aria aura ok okay hello hi sir madam number phone id digit digits last and is
  zero oh one two three four five six seven eight nine`.split(/\s+/),
);

/** Very short or neutral lines ("okay", "103") keep whatever language the call is already in. */
export function detectLanguage(text: string, previous: Language): Language {
  let hindi = 0, english = 0;
  const native = DEVANAGARI.test(text);
  for (const w of words(text)) {
    if (DEVANAGARI.test(w) || ROMAN_HINDI.has(w)) hindi++;
    else if (!NEUTRAL.has(w)) english++;
  }
  // One Hindi-looking word in an all-Latin line is more likely a coincidence than a language switch.
  if (hindi === 0 || (!native && hindi === 1 && english >= 2)) return english >= 2 ? 'English' : previous;
  if (hindi + english < 2) return previous === 'English' ? 'Hindi' : previous;
  return english / (hindi + english) >= 0.15 ? 'Hinglish' : 'Hindi';
}

const BACKCHANNEL = new Set(
  `hmm hm mm mhm uh um ah oh ok okay right yes yeah yep haan han haa ji accha acha achha theek thik hai sure cool
  हम्म हूं हूँ हां हाँ जी अच्छा ठीक है ओके ओह`.split(/\s+/),
);
const STOP_WORDS = new Set(
  `stop wait hold no nahi nahin ruko rukiye suno suniye listen excuse sorry hello
  रुको रुकिए रुकिये सुनो सुनिए नहीं नही बस एक हेलो हैलो`.split(/\s+/),
);

export const isBackchannel = (text: string) => words(text).every((w) => BACKCHANNEL.has(w));

/**
 * Called while Aria is speaking. A cough produces no words, "hmm" is only
 * listening, and the speaker leaking into the mic repeats what Aria is saying.
 * None of those should cut her off.
 */
export function isInterruption(heard: string, ariaIsSaying: string): boolean {
  const said = words(heard);
  if (said.length === 0 || isBackchannel(heard)) return false;
  const own = new Set(words(ariaIsSaying));
  const echoed = said.filter((w) => own.has(w)).length / said.length;
  if (said.length >= 2 && echoed >= 0.7) return false;
  if (said.some((w) => STOP_WORDS.has(w) && !own.has(w))) return true;
  return said.filter((w) => !BACKCHANNEL.has(w)).length >= 2;
}

// Only words that cannot end a sentence. "Order" and "number" are not here:
// "cancel my order" is complete, and waiting on it added 1.3 s to that reply.
const DANGLING =
  /(\b(is|my|the|and|but|because|hai ki|aur|lekin|mera|meri|a)|(^|\s)(और|लेकिन|मेरा|मेरी|कि|क्योंकि))[\s,.…]*$/i;

/** "My order number is…" followed by a pause is not the end of a turn. */
export const looksUnfinished = (text: string) => DANGLING.test(text.trim()) && words(text).length < 14;

const GOODBYE =
  /\b(bye|goodbye|that'?s all|that is all|nothing else|no thanks|no thank you|bas itna hi|aur kuch nahi|shukriya bye)\b|(बाय|बस इतना ही|और कुछ नहीं|अलविदा|गुडबाय)/i;
export const isGoodbye = (text: string) => GOODBYE.test(text);
