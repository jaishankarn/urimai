"""Rule-based understanding of short spoken or typed replies, in Tamil, English and Tamil in English letters.

This converts what was said into what to type (number words to digits, a spoken date to a date, a spoken choice to
the list's option). It does not validate: lengths, formats and ranges are the website's to check, and the widget
passes the website's messages on.

No key is needed. The AI fallback (ai.py) is used only when these rules cannot parse a reply, and every value
it returns is passed back through these rules before use.
"""
import datetime as dt
import difflib
import re
import unicodedata

from app.contracts.handoff import Expecting, FieldInfo, Understanding

COMMANDS: dict[str, list[str]] = {
    "yes": ["yes", "yeah", "yep", "yup", "ya", "ok", "okay", "correct", "right", "sure", "fine", "haan", "ha",
            "that is right", "thats right", "it is right", "its right", "ஆமாம்", "ஆம்", "ஆமா", "சரி", "சரிதான்",
            "ஓகே", "சரியாக உள்ளது", "சரியா இருக்கு", "aamaa", "aama", "aamam", "aam", "sari", "seri", "sarithan",
            "correct than", "ok sari"],
    "no": ["no", "nope", "nah", "not correct", "wrong", "incorrect", "not right", "இல்லை", "இல்ல", "தவறு", "தப்பு",
           "வேண்டாம்", "சரியில்லை", "illa", "illai", "ille", "thappu", "thavaru", "vendam", "sariyilla"],
    "done": ["done", "finished", "completed", "complete", "i did it", "i have done it", "ok done", "uploaded",
             "typed", "ticked", "முடிந்தது", "முடிஞ்சது", "ஆச்சு", "முடிச்சாச்சு", "போட்டாச்சு", "செய்துவிட்டேன்",
             "பண்ணிட்டேன்", "mudinjathu", "mudinjadhu", "mudinthathu", "achu", "aachu", "pottachu", "panniten"],
    "repeat": ["repeat", "again", "say again", "say that again", "pardon", "once more", "repeat please",
               "மீண்டும்", "திரும்ப", "திரும்பச் சொல்லுங்கள்", "மறுபடியும்", "meendum", "thirumba", "marupadiyum"],
    "skip": ["skip", "skip it", "skip this", "later", "தவிர்", "விடுங்கள்", "அப்புறம்", "vidunga", "appuram"],
    "stop": ["stop", "cancel", "quit", "exit", "stop filling", "நிறுத்து", "நிறுத்துங்கள்", "போதும்", "niruthu",
             "nirutthu", "podhum", "pothum"],
    "back": ["back", "go back", "previous", "previous question", "பின்செல்", "முந்தைய", "பின்னாடி", "pinnadi",
             "munthaiya"],
    "help": ["what is this", "what is that", "explain", "help", "why", "what does it mean", "i dont understand",
             "இது என்ன", "என்ன இது", "புரியவில்லை", "புரியல", "ஏன்", "enna idhu", "idhu enna", "puriyala",
             "puriyavillai"],
}
# Leading words people add before a value ("my number is ...").
FILLERS = ["my name is", "my number is", "my mobile number is", "the number is", "my pin code is", "it is", "its",
           "it's", "this is", "i am", "i live in", "i live at", "we live in", "we live at", "i stay in", "i stay at",
           "i am from", "im from", "i'm from", "we are from", "we come from", "i come from", "he was a", "she was a",
           "he worked as a", "she worked as a", "he was working as a", "she was working as a", "he was working as",
           "she was working as", "working as a", "working as", "he was", "she was", "he is", "she is", "they were",
           "he worked as", "she worked as", "it was a", "it was an", "it is a", "it was", "called", "it is called",
           "he died at", "she died at", "என் பெயர்", "என் எண்", "என் பெயர்", "பெயர்", "en peyar",
           "en per", "en number"]

UNITS = {
    "zero": 0, "oh": 0, "o": 0, "one": 1, "two": 2, "three": 3, "four": 4, "five": 5, "six": 6, "seven": 7,
    "eight": 8, "nine": 9, "ten": 10, "eleven": 11, "twelve": 12, "thirteen": 13, "fourteen": 14, "fifteen": 15,
    "sixteen": 16, "seventeen": 17, "eighteen": 18, "nineteen": 19,
    "பூஜ்ஜியம்": 0, "பூஜ்யம்": 0, "சைபர்": 0, "ஒன்று": 1, "ஒண்ணு": 1, "இரண்டு": 2, "ரெண்டு": 2, "மூன்று": 3,
    "மூணு": 3, "நான்கு": 4, "நாலு": 4, "ஐந்து": 5, "அஞ்சு": 5, "ஆறு": 6, "ஏழு": 7, "எட்டு": 8, "ஒன்பது": 9,
    "பத்து": 10,
    "poojyam": 0, "saibar": 0, "onnu": 1, "ondru": 1, "rendu": 2, "irandu": 2, "moonu": 3, "moondru": 3,
    "naalu": 4, "nangu": 4, "anju": 5, "ainthu": 5, "aaru": 6, "ezhu": 7, "yezhu": 7, "ettu": 8, "onbadhu": 9,
    "onbathu": 9, "pathu": 10,
}
TENS = {"twenty": 20, "thirty": 30, "forty": 40, "fifty": 50, "sixty": 60, "seventy": 70, "eighty": 80,
        "ninety": 90}
ORDINALS = {"first": 1, "second": 2, "third": 3, "fourth": 4, "fifth": 5, "sixth": 6, "seventh": 7, "eighth": 8,
            "ninth": 9, "tenth": 10, "eleventh": 11, "twelfth": 12, "thirteenth": 13, "fourteenth": 14,
            "fifteenth": 15, "sixteenth": 16, "seventeenth": 17, "eighteenth": 18, "nineteenth": 19,
            "twentieth": 20, "thirtieth": 30}
REPEATS = {"double": 2, "triple": 3}
MONTHS = {
    "january": 1, "jan": 1, "february": 2, "feb": 2, "march": 3, "mar": 3, "april": 4, "apr": 4, "may": 5,
    "june": 6, "jun": 6, "july": 7, "jul": 7, "august": 8, "aug": 8, "september": 9, "sep": 9, "sept": 9,
    "october": 10, "oct": 10, "november": 11, "nov": 11, "december": 12, "dec": 12,
    "ஜனவரி": 1, "பிப்ரவரி": 2, "மார்ச்": 3, "ஏப்ரல்": 4, "மே": 5, "ஜூன்": 6, "ஜூலை": 7, "ஆகஸ்ட்": 8,
    "ஆகஸ்டு": 8, "செப்டம்பர்": 9, "அக்டோபர்": 10, "நவம்பர்": 11, "டிசம்பர்": 12,
}
TAMIL_DIGITS = str.maketrans("௦௧௨௩௪௫௬௭௮௯", "0123456789")


def clean(text: str) -> str:
    """Lower case, Tamil digits to 0-9, punctuation to spaces (keeping @ . / - inside values), spaces collapsed."""
    text = unicodedata.normalize("NFC", text).translate(TAMIL_DIGITS).lower()
    text = text.replace("’", "'").replace("'", "")
    text = re.sub(r"[!?,;:\"()\[\]{}।…“”]+", " ", text)
    text = re.sub(r"(?<![\w@])\.|\.(?![\w])", " ", text)  # full stops that end a sentence
    return re.sub(r"\s+", " ", text).strip()


def _command(text: str, prefix: bool) -> tuple[str, str] | None:
    """(intent, rest) if the text is a command, or starts with one when prefix is True."""
    best = None
    for intent, phrases in COMMANDS.items():
        for phrase in phrases:
            if text == phrase:
                return intent, ""
            if prefix and text.startswith(phrase + " ") and (best is None or len(phrase) > len(best[2])):
                best = (intent, text[len(phrase) + 1:].strip(), phrase)
    return (best[0], best[1]) if best else None


# Lead-ins such as "address is", "my husband's name was", "the pin code is" or "village: ". The words before the verb
# are dropped only when every one of them is a possessive, a word of the field's own label or a common form noun, so
# a value that merely contains "is" is kept whole.
LEAD_OWNERS = {"my", "the", "our", "his", "her", "their", "your", "its", "it", "this", "that", "full", "late",
               "என்", "எனது", "என்னுடைய", "எங்கள்", "எங்களுடைய", "அவர்", "அவருடைய", "அவரது", "en", "enga", "ennoda"}
LEAD_NOUNS = {"name", "address", "number", "no", "mobile", "phone", "cell", "contact", "pin", "pincode", "code",
              "postal", "post", "village", "town", "city", "ward", "taluk", "block", "district", "street", "door",
              "house", "home", "place", "area", "locality", "panchayat", "age", "date", "birth", "death", "cause",
              "work", "job", "occupation", "relationship", "relation", "husband", "husbands", "wife", "wifes",
              "father", "fathers", "mother", "mothers", "of", "and", "or", "current", "permanent",
              "பெயர்", "முகவரி", "எண்", "கைபேசி", "தொலைபேசி", "கிராமம்", "ஊர்", "வட்டம்", "மாவட்டம்", "தெரு",
              "கதவு", "வீடு", "அஞ்சல்", "குறியீடு", "பின்கோடு", "வயது", "தேதி", "வேலை", "கணவர்", "கணவரின்",
              "மனைவி", "மனைவியின்", "peyar", "per", "mugavari", "oor", "ooru"}
# A verb is a whole word (Tamil letters are not all "word" characters to re, so no \b); ":" and "=" may touch.
LEAD_VERB = r"(?:(?<!\S)(?:is|was|are|were|will be|would be|ஆகும்|என்பது)(?=[\s,:;.\-]|$)|[:=]|(?<=\s)-(?=\s))"
# Talk that may come before the field word or the verb ("I want to say my address is ..."; "the address I gave is ...").
TALK_WORDS = {"i", "want", "to", "say", "have", "gave", "that", "the", "so", "it", "will", "be", "now", "please", "just",
              "also", "this", "and", "which", "you", "we", "need", "like", "tell", "give", "is", "was"}
# A Tamil reply puts the noun first and no verb: "என் முகவரி 12 காந்தி தெரு". Without a verb, only after a possessive.


def _lead_words(field: "FieldInfo | None") -> set[str]:
    label = clean(field.label) if field and field.label else ""
    return LEAD_OWNERS | LEAD_NOUNS | set(label.split())


# Talk around a value: "okay, ...", "so ...", "... only", "..., that's it", "... ஆகும்". Dropped only when there is
# more to the reply than them.
OPENERS = {"ok", "okay", "yes", "yeah", "so", "well", "um", "umm", "uh", "ah", "actually", "see", "haan", "sari",
           "சரி", "ஆம்", "ஆமாம்"}
CLOSERS = ["thats it", "that is it", "thats all", "that is all", "only", "please", "thank you", "thanks", "sir",
           "madam", "ஆகும்", "தான்", "அவ்வளவுதான்", "avvalavu thaan"]
# Words that may stand beside a number in a box that takes only digits ("64 years", "pin code 625106").
BESIDE_DIGITS = {"i", "am", "im", "is", "was", "years", "year", "yrs", "old", "aged", "rupees", "rs"}


def trim_talk(text: str) -> str:
    words = text.split()
    while len(words) > 1 and clean(words[0]) in OPENERS:
        words = words[1:]
    trimmed = " ".join(words)
    for _ in range(3):
        said = clean(trimmed)
        closer = next((c for c in CLOSERS if said.endswith(" " + c) and said != c), None)
        if not closer:
            break
        # Cut the same number of words from the original, keeping its case and punctuation.
        trimmed = " ".join(trimmed.split()[: -len(closer.split())]).rstrip(" ,.;-")
    return trimmed or text


def strip_lead_in(text: str, field: "FieldInfo | None") -> str:
    """'Address is 12 Gandhi Street' -> '12 Gandhi Street'. Case and punctuation of the value are kept."""
    allowed = _lead_words(field)

    def lead(words: str) -> bool:
        said = clean(words).split()
        return all(w in allowed for w in said)

    def talk(words: str) -> bool:
        """Talk around the field word: only talk words, and at least one word that names the field."""
        said = clean(words).split()
        return bool(said) and all(w in allowed or w in TALK_WORDS for w in said) and any(w in allowed for w in said)

    # "address is ...", "my husband's name was ...", "taluk: ...", "is ..."
    found = re.match(rf"^\s*(.*?)\s*{LEAD_VERB}\s*(\S.*)$", text, flags=re.I | re.S)
    if found and (lead(found.group(1)) or talk(found.group(1))):
        rest = re.sub(r"^[\s:,;.=\-]+", "", found.group(2)).strip()  # "is: ..." and "is, ..." leave the separator behind
        # "it was a heart attack": the article goes too, but only here, since a name may begin with the initial A.
        if clean(found.group(1)) in ("it", "this", "that"):
            rest = re.sub(r"^(?:a|an)\s+(?=\S)", "", rest, flags=re.I)
        return rest
    # "Murugan is his name", "12 Gandhi Street is my address"
    tail = re.match(rf"^(.+?)\s+(?:is|was)\s+(\S+(?:\s+\S+){{0,3}})\s*[.!]?\s*$", text, flags=re.I | re.S)
    if tail and clean(tail.group(2)).split()[:1] and clean(tail.group(2)).split()[0] in LEAD_OWNERS and lead(tail.group(2)):
        return tail.group(1).strip()
    # No verb: "my address 12 Gandhi Street", "என் முகவரி 12 காந்தி தெரு"
    words = text.split()
    if words and clean(words[0]) in LEAD_OWNERS - {"it", "this", "that", "the"}:
        n = 1
        while n < len(words) - 1 and clean(words[n]) and lead(words[n]):
            n += 1
        if n > 1:
            return " ".join(words[n:]).strip()
    return text


def _strip_fillers(text: str) -> str:
    for filler in sorted(FILLERS, key=len, reverse=True):
        if text.startswith(filler + " "):
            return text[len(filler) + 1:].strip()
    return text


def spoken_digits(text: str) -> str | None:
    """'nine eight double four 0 1' -> '984401'. None if any word is not part of a number."""
    out, repeat = [], 1
    tokens = [t.lstrip("+") for t in re.findall(r"[^\s\-]+", text) if t.lstrip("+")]
    i = 0
    while i < len(tokens):
        token = tokens[i]
        if token.isdigit():
            out.append(token * repeat if len(token) == 1 else token)
            repeat = 1
        elif token in REPEATS:
            repeat = REPEATS[token]
        elif token in UNITS:
            out.append(str(UNITS[token]) * repeat)
            repeat = 1
        elif token in TENS:
            value = TENS[token]
            if i + 1 < len(tokens) and tokens[i + 1] in UNITS and 0 < UNITS[tokens[i + 1]] < 10:
                value += UNITS[tokens[i + 1]]
                i += 1
            out.append(str(value))
        elif token in ("and", "plus", "+"):
            pass
        else:
            return None
        i += 1
    return "".join(out) or None


# ---- amounts of money: "1,000 rupees", "two thousand", "fifteen hundred", "ஆயிரத்து ஐநூறு" ----
# Words around an amount that do not change it. Anything else ("1000 for my son") makes the reply unclear.
AROUND_AN_AMOUNT = {
    "rupees", "rupee", "rs", "inr", "₹", "rupaai", "rubai", "ரூபாய்", "ரூ", "ரூபா", "only", "about", "around",
    "approximately", "roughly", "nearly", "almost", "per", "a", "month", "monthly", "every", "each", "the", "is", "its",
    "it", "and", "income", "salary", "pay", "my", "our", "total", "சுமார்", "மாதம்", "மாசம்", "மாதத்திற்கு",
    "மாதத்துக்கு", "வருமானம்", "சம்பளம்", "மொத்தம்", "masam", "maasam", "sumar",
}
NOTHING = {"nothing", "none", "nil", "no income", "no salary", "no money", "not any", "எதுவும் இல்லை", "ஒன்றும் இல்லை",
           "வருமானம் இல்லை", "இல்லை", "illai", "ethuvum illai", "onnum illai"}
SCALES = {"hundred": 100, "thousand": 1000, "k": 1000, "lakh": 100_000, "lakhs": 100_000, "lac": 100_000,
          "lacs": 100_000, "crore": 10_000_000, "crores": 10_000_000, "நூறு": 100, "ஆயிரம்": 1000, "லட்சம்": 100_000,
          "லட்சத்து": 100_000, "aayiram": 1000, "ayiram": 1000, "latcham": 100_000, "lacham": 100_000}
# Tamil joins a number to "thousand" and "hundred" in one word.
TAMIL_AMOUNTS = {
    "ஆயிரத்து": 1000, "இரண்டாயிரம்": 2000, "ரெண்டாயிரம்": 2000, "இரண்டாயிரத்து": 2000, "மூவாயிரம்": 3000,
    "மூன்றாயிரம்": 3000, "மூவாயிரத்து": 3000, "நாலாயிரம்": 4000, "நான்காயிரம்": 4000, "நாலாயிரத்து": 4000,
    "ஐயாயிரம்": 5000, "ஐந்தாயிரம்": 5000, "அஞ்சாயிரம்": 5000, "ஐயாயிரத்து": 5000, "ஆறாயிரம்": 6000,
    "ஆறாயிரத்து": 6000, "ஏழாயிரம்": 7000, "ஏழாயிரத்து": 7000, "எட்டாயிரம்": 8000, "எட்டாயிரத்து": 8000,
    "ஒன்பதாயிரம்": 9000, "பத்தாயிரம்": 10_000, "பத்தாயிரத்து": 10_000, "இருநூறு": 200, "முந்நூறு": 300,
    "முன்னூறு": 300, "நானூறு": 400, "ஐநூறு": 500, "அஞ்சூறு": 500, "அறுநூறு": 600, "எழுநூறு": 700, "எண்ணூறு": 800,
    "தொள்ளாயிரம்": 900, "நூற்றி": 100, "ஆயிரம்ரூபாய்": 1000,
}


def spoken_amount(text: str) -> int | None:
    """An amount of money, from digits or words, with a currency or "a month" around it. None if anything else is said."""
    said = text.replace("₹", " ₹ ")
    said = re.sub(r"(\d)\s*(k)\b", r"\1 k", said)  # "5k"
    if said.strip() in NOTHING:
        return 0
    total, current, seen = 0.0, 0.0, False
    # The kind of the last number word: two numbers side by side ("one two", "500 600") are not one amount and are
    # left unclear, except a ten followed by a unit ("twenty five").
    last = ""
    for token in said.split():
        if re.fullmatch(r"\d+(\.\d+)?", token):
            if last:
                return None
            current, seen, last = current + float(token), True, "digits"
        elif token in UNITS or token in TENS:
            unit = token in UNITS
            if last and not (last == "tens" and unit and 0 < UNITS[token] < 10):
                return None
            current, seen, last = current + (UNITS[token] if unit else TENS[token]), True, "unit" if unit else "tens"
        elif token in SCALES:
            last = ""
            scale = SCALES[token]
            if scale == 100:
                current = (current or 1) * 100
            else:
                total, current = total + (current or 1) * scale, 0.0
            seen = True
        elif token in TAMIL_AMOUNTS:
            last = ""
            value = TAMIL_AMOUNTS[token]
            if value >= 1000:
                total, current = total + value, 0.0
            else:
                current += value
            seen = True
        elif token not in AROUND_AN_AMOUNT:
            return None
    amount = total + current
    return int(round(amount)) if seen and amount == round(amount, 2) else None


def spoken_number(text: str) -> int | None:
    """A single number such as 'fifty eight', '58', '14th' or 'twenty first'."""
    total, seen = 0, False
    for token in re.sub(r"(\d+)(st|nd|rd|th)\b", r"\1", text.strip()).split():
        value = int(token) if token.isdigit() else TENS.get(token, ORDINALS.get(token, UNITS.get(token)))
        if value is None:
            return None
        total, seen = total + value, True
    return total if seen else None


def parse_date(text: str, today: dt.date | None = None) -> dt.date | None:
    today = today or dt.date.today()
    text = clean(text).replace(" of ", " ")
    numeric = re.fullmatch(r"(\d{1,2})\s*[/\-. ]\s*(\d{1,2})\s*[/\-. ]\s*(\d{2}|\d{4})", text)
    iso = re.fullmatch(r"(\d{4})-(\d{1,2})-(\d{1,2})", text)
    if iso:
        y, m, d = int(iso[1]), int(iso[2]), int(iso[3])
    elif numeric:
        d, m, y = int(numeric[1]), int(numeric[2]), int(numeric[3])
    else:
        words = text.split()
        month_at = next((i for i, w in enumerate(words) if w in MONTHS), None)
        if month_at is None:
            return None
        m = MONTHS[words[month_at]]
        before, after = " ".join(words[:month_at]), words[month_at + 1:]
        if before:  # "14 march 1968"
            d = spoken_number(before)
            year_words = after
        else:       # "march 14 1968"
            if not after:
                return None
            d = spoken_number(after[0])
            year_words = after[1:]
        year_text = "".join(year_words) if all(w.isdigit() for w in year_words) else " ".join(year_words)
        if not year_text or d is None:
            return None
        y = int(year_text) if year_text.isdigit() else _spoken_year(year_text)
        if y is None:
            return None
    if y < 100:  # two-digit year: a birth date is in the past
        y += 2000 if 2000 + y <= today.year else 1900
    try:
        date = dt.date(y, m, d)
    except ValueError:
        return None
    return date  # whether the date is allowed (past, age limits) is the website's to say


def _spoken_year(text: str) -> int | None:
    """'nineteen sixty eight' -> 1968."""
    words = text.split()
    if len(words) >= 2 and words[0] in UNITS and UNITS[words[0]] >= 10:
        rest = spoken_number(" ".join(words[1:]))
        if rest is not None and rest < 100:
            return UNITS[words[0]] * 100 + rest
    return None


def format_date(date: dt.date, fmt: str | None) -> str:
    fmt = (fmt or "dd/mm/yyyy").lower()
    return fmt.replace("dd", f"{date.day:02d}").replace("mm", f"{date.month:02d}").replace("yyyy", f"{date.year}")


def _norm_option(text: str) -> str:
    return re.sub(r"\s+", " ", re.sub(r"[^\w\s]", " ", unicodedata.normalize("NFC", text).lower())).strip()


def match_option(text: str, options: list[str], aliases: dict[str, list[str]] | None = None) -> str | None | list:
    """The option meant by the reply; a list of candidates if it is ambiguous; None if nothing matches."""
    said = _norm_option(text)
    if not said or not options:
        return None
    if len(said.split()) > 1 and all(len(w) == 1 for w in said.split()):  # "m b c" -> "mbc"
        said = said.replace(" ", "")
    names: list[tuple[str, str]] = [(_norm_option(o), o) for o in options]
    for key, words in (aliases or {}).items():
        # An alias key names an option exactly, or the code it starts with ("MBC" for "MBC – Most Backward Class").
        targets = [o for o in options if o == key] or [o for o in options if _norm_option(o).startswith(_norm_option(key) + " ")]
        for option in targets[:1]:
            names += [(_norm_option(key), option)] + [(_norm_option(w), option) for w in words]
    starts = {o for n, o in names if n.startswith(said + " ")}
    exact = {o for n, o in names if n == said or n.replace(" ", "") == said.replace(" ", "")}
    if len(exact) == 1:
        return exact.pop()
    if not exact and len(starts) == 1:  # "mbc" for "MBC – Most Backward Class"
        return starts.pop()
    contained = [(len(n), o) for n, o in names if n and re.search(rf"(?<!\w){re.escape(n)}(?!\w)", said)]
    if contained:
        longest = max(length for length, _ in contained)
        found = sorted({o for length, o in contained if length == longest})
        return found[0] if len(found) == 1 else found
    # Spelling slips only: every word must closely match, so "Madurai West" never becomes "Madurai East".
    def close(option: str) -> float:
        a, b = said.split(), option.split()
        if len(a) != len(b):
            return 0.0
        ratios = [difflib.SequenceMatcher(None, x, y).ratio() for x, y in zip(a, b)]
        return min(ratios) if min(ratios) >= 0.8 else 0.0
    scored = sorted(((close(n), o) for n, o in names if n), reverse=True)
    if scored and scored[0][0] > 0:
        close_ones = sorted({o for score, o in scored if score >= scored[0][0] - 0.02})
        return close_ones[0] if len(close_ones) == 1 else close_ones
    return None


def normalise(field: FieldInfo, text: str) -> tuple[str | None, str | None]:
    """(value, None) or (None, problem line key)."""
    text = trim_talk(strip_lead_in(trim_talk(text), field))
    text_in = text.translate(TAMIL_DIGITS)
    text = _strip_fillers(clean(text))
    if not text:
        return None, "not_understood"
    kind = field.kind or "text"
    if kind == "amount":
        # Commas inside a number group digits ("1,00,000"); elsewhere they are pauses.
        amount = spoken_amount(_strip_fillers(clean(re.sub(r"(?<=\d),(?=\d)", "", text_in))))
        return (str(amount), None) if amount is not None else (None, "not_understood")
    if kind in ("digits", "mobile", "pincode"):
        digits = spoken_digits(text)
        if digits is None:  # "64 years", "pin code 625106": only words that cannot be part of the number
            beside = _lead_words(field) | BESIDE_DIGITS
            digits = spoken_digits(" ".join(w for w in text.split() if w not in beside))
        if digits is None:
            return None, "not_understood"
        if kind == "mobile":  # a spoken country code or trunk zero is not part of the number people type
            if len(digits) == 12 and digits.startswith("91"):
                digits = digits[2:]
            elif len(digits) == 11 and digits.startswith("0"):
                digits = digits[1:]
        return digits, None
    if kind == "email":
        email = re.sub(r"\s+(at|அட்)\s+", "@", f" {text} ")
        email = re.sub(r"\s+(dot|புள்ளி|pulli)\s+", ".", email).replace(" ", "")
        return email, None
    if kind == "date":
        date = parse_date(text)
        words = text.split()
        # "on 5 June 2023", "he died on 5 June 2023": words before the date, none of them part of it.
        for cut in range(1, min(7, len(words))):
            if date or re.search(r"\d", words[cut - 1]):
                break
            date = parse_date(" ".join(words[cut:]))
        return (date.isoformat(), None) if date else (None, "bad_date")
    if kind == "choice":
        found = match_option(text, field.options, field.aliases)
        if isinstance(found, str):
            return found, None
        return None, "ambiguous" if found else "not_in_list"
    if kind == "name_latin":
        letters = text.split()
        if len(letters) > 1 and all(len(w) == 1 for w in letters):  # spelt letter by letter
            text = "".join(letters)
        # A name in another script is passed on as said; the widget turns it into English letters when it can.
        return re.sub(r"\s+", " ", text).strip(" ."), None
    letters = [w for w in re.split(r"[\s,.\-]+", text_in) if w]
    if len(letters) > 1 and all(len(w) == 1 and w.isalpha() for w in letters):  # spelt letter by letter
        return "".join(letters).upper(), None
    # Free text keeps the person's own letter case.
    original = re.sub(r"\s+", " ", unicodedata.normalize("NFC", text_in)).strip().strip(".!?।, ")
    for filler in sorted(FILLERS, key=len, reverse=True):
        if original.lower().startswith(filler + " "):
            original = original[len(filler) + 1:].strip()
            break
    return original or text, None


def understand(field: FieldInfo, expecting: Expecting, utterance: str) -> Understanding:
    text = clean(utterance)
    if not text:
        return Understanding(intent="unclear", problem="not_understood")
    if expecting == "confirm":
        found = _command(text, prefix=True)
        if found:
            intent, rest = found
            if intent == "no" and rest:  # "no, it is 9876543210"
                value, _ = normalise(field, rest)
                return Understanding(intent="no", value=value)
            if intent == "yes" and rest and _command(rest, prefix=True) and _command(rest, prefix=True)[0] == "no":
                return Understanding(intent="unclear", problem="not_understood")
            return Understanding(intent=intent)
        # A new value instead of yes or no is a correction.
        value, problem = normalise(field, utterance)
        return Understanding(intent="no", value=value) if value else Understanding(intent="unclear", problem=problem)
    found = _command(text, prefix=False)
    if expecting == "done":
        if found:
            return Understanding(intent="done" if found[0] == "yes" else found[0])
        return Understanding(intent="unclear", problem="not_understood")
    # expecting a value: a whole-reply command wins, except yes/no, which may be an option ("Yes" / "No").
    if found and found[0] not in ("yes", "no"):
        return Understanding(intent=found[0])
    value, problem = normalise(field, utterance)
    if value is not None:
        return Understanding(intent="value", value=value)
    if found:
        return Understanding(intent=found[0])
    return Understanding(intent="unclear", problem=problem)
