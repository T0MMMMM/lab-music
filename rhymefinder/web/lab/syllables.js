const VOWELS = "aeiouyàâäéèêëîïôöùûüœæ";
const SEPARATE_VOWELS = /^(é[aoiuéè]|[ao]é|[aeiou][ïëö]|ao|oa)$/;
const PLURAL_SUBJECT = /(^| )(ils|elles)( (se|me|te|le|la|les|nous|vous|ne|y|en))*$/i;

function isSpokenVowel(word, index) {
  const letter = word[index];
  if (!letter || !VOWELS.includes(letter)) return false;
  const isSilentU = letter === "u" && (word[index - 1] === "q" || (word[index - 1] === "g" && /[eiéèêy]/.test(word[index + 1] ?? "")));
  const isConsonantY = letter === "y" && index > 0 && VOWELS.includes(word[index - 1]) && VOWELS.includes(word[index + 1] ?? "-");
  return !isSilentU && !isConsonantY;
}

/**
 * Groupes de voyelles prononcés d'un seul coup, sans le e muet final.
 * @param {string} word en minuscules
 * @param {boolean} hasPluralSubject vrai après « ils » ou « elles », où la fin -ent est muette
 * @returns {{start: number, end: number}[]}
 */
function findVowelGroups(word, hasPluralSubject) {
  const groups = [];
  for (let index = 0; index < word.length; index++) {
    if (!isSpokenVowel(word, index)) continue;
    const previous = groups.at(-1);
    const isSameSound = previous?.end === index - 1 && !SEPARATE_VOWELS.test(word.slice(index - 1, index + 1));
    if (isSameSound) previous.end = index;
    else groups.push({ start: index, end: index });
  }
  const ending = groups.length > 1 ? word.slice(groups.at(-1).start) : "";
  if (ending === "e" || ending === "es" || (ending === "ent" && hasPluralSubject)) groups.pop();
  return groups;
}

function findCut(word, group, nextGroup) {
  const consonantCount = nextGroup.start - group.end - 1;
  if (consonantCount <= 1) return group.end + 1;
  const isInseparablePair = /[lrh]/.test(word[nextGroup.start - 1]) && !/[lrnm]/.test(word[nextGroup.start - 2]);
  return nextGroup.start - (isInseparablePair ? 2 : 1);
}

function splitWord(word, hasPluralSubject) {
  const lowerWord = word.toLowerCase();
  const groups = findVowelGroups(lowerWord, hasPluralSubject);
  const cuts = groups.slice(1).map((group, index) => findCut(lowerWord, groups[index], group));
  return groups.map((_, index) => word.slice(cuts[index - 1] ?? 0, cuts[index] ?? word.length));
}

/**
 * Découpe une ligne en syllabes telles qu'on les rappe ; un mot sans voyelle se colle au suivant.
 * @param {string} line
 * @returns {string[]}
 */
export function splitSyllables(line) {
  const words = line.replace(/[’`]/g, "'").match(/[\p{L}']+/gu) ?? [];
  let prefix = "";
  return words.flatMap((word, index) => {
    const syllables = splitWord(word, PLURAL_SUBJECT.test(words.slice(0, index).join(" ")));
    if (!syllables.length) {
      prefix += word;
      return [];
    }
    syllables[0] = prefix + syllables[0];
    prefix = "";
    return syllables;
  });
}
