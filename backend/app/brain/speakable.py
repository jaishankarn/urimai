"""The only words the paid text-to-speech route will say: the app's own.

Without this, anyone with a public link could use the project's key to speak any text.
"""
import re
from collections import OrderedDict

from app.contracts.content import Content

REMEMBERED = 600

# The name is written "Urimai" on screen, but the English voice says it wrong ("Orimai", "Murimai") and "Oorimai" comes
# out right. Only what is spoken changes; the screen and the saved lines keep the written name.
SPOKEN_AS = {"en": (re.compile(r"\bUrimai\b"), "Oorimai")}


def pronounced(text: str, lang: str) -> str:
    """The words as the voice should say them."""
    pattern, spoken = SPOKEN_AS.get(lang, (None, ""))
    return pattern.sub(spoken, text) if pattern else text


def _saved(content: Content) -> set[str]:
    ui = content.ui
    texts = set(ui.values())
    for question in content.questions:
        wordings = question.wordings()
        texts.update(wordings)
        answers = [option.label for option in question.options or []] + [ui["dont_know"]]
        if question.type == "number":
            answers += [str(n) for n in range(question.min or 0, (question.max or 120) + 1)]
        for answer in answers:
            # These two shapes match what the screen reads back (journey/Talk.tsx).
            texts.update(f"{text} {answer}." for text in wordings)
            texts.add(f"{ui['last_answer']}: {answer}.")
    return texts


class Speakable:
    def __init__(self, lines: dict[str, Content]):
        self._saved = {lang: _saved(content) for lang, content in lines.items()}
        # Suggestion sentences are built from the rules when asked for. ponytail: in this one process only;
        # with several server processes this needs shared storage or signed text.
        self._written: OrderedDict[tuple[str, str], None] = OrderedDict()

    def add(self, lang: str, texts: list[str]) -> None:
        """Fixed lines that are always the app's own, such as the questions and instructions in a form map."""
        self._saved[lang].update(texts)

    def remember(self, lang: str, texts: list[str]) -> None:
        for text in texts:
            self._written[(lang, text)] = None
            self._written.move_to_end((lang, text))
        while len(self._written) > REMEMBERED:
            self._written.popitem(last=False)

    def allows(self, lang: str, text: str) -> bool:
        return text in self._saved[lang] or (lang, text) in self._written
