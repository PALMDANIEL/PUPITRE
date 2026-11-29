"""
Corrections partagées par les chorales (deploy/recuperer-corrections.sh) → banc d'essai privé d'AIT.

Une correction n'est pas une bonne réponse : l'éditeur ne change que la hauteur des notes (il n'ajoute pas une note
oubliée et ne corrige pas un rythme, alors que les notes perdues sont la 1re erreur sur les copies des chorales), et une
chorale qui ne lit pas la musique peut se tromper. « Confirmée » veut dire : quelqu'un d'AIT qui lit la musique a comparé
TOUTE la partition corrigée à la copie (epreuve.py), et l'a complétée dans MuseScore là où il manque des notes ou des
rythmes (corrigee.musicxml remplacé) ; il pose alors le fichier « confirmee » dans le dossier. Seules ces corrections
entrent au banc. Les autres sont listées comme pistes (titre, nombre de notes changées), à contrôler.
Le banc (~/pupitre/banc-corrections) n'est jamais dans Git : ce sont des copies d'œuvres protégées.

Usage : <python du moteur> importer_corrections.py [dossier des corrections reçues] [dossier du banc]
Puis : <python du moteur> run_bench.py ~/pupitre/banc-corrections   (lecture de chaque copie par le moteur actuel)
"""
import json
import pathlib
import shutil
import sys

from music21 import converter

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
from run_bench import NAMES, lev  # noqa: E402

HOME = pathlib.Path.home() / "pupitre"
ALIASES = {"soprano": "Soprano", "alto": "Alto", "ténor": "Ténor", "tenor": "Ténor", "basse": "Basse", "bass": "Basse"}


def voices_of(xml: pathlib.Path) -> dict:
    """Voix d'une partition reconstituée (une partie par voix, nommée) : hauteurs MIDI, note liée comptée une fois."""
    sc = converter.parse(str(xml))
    out = {}
    for i, part in enumerate(sc.parts):
        notes = []
        for n in part.recurse().notes:
            if not n.pitches or (n.tie is not None and n.tie.type in ("stop", "continue")):
                continue
            notes.append(int(max(n.pitches, key=lambda q: q.ps).midi))
        name = ALIASES.get((part.partName or "").strip().split(" ")[0].lower(), f"V{i + 1}")
        if name in out:
            name = f"V{i + 1}"
        out[name] = notes
    if len(out) == 4 and set(out) != set(NAMES):  # quatre voix mal nommées : dans l'ordre de la page
        out = dict(zip(NAMES, out.values()))
    return out


def changed(before: dict, after: dict) -> int:
    return sum(lev(before.get(k, []), v) for k, v in after.items())


def make_source(src: pathlib.Path, case: pathlib.Path) -> bool:
    """Copie d'origine (photo ou PDF du site), sinon les pages du chant (une image, ou un PDF de plusieurs pages)."""
    orig = next((p for p in src.iterdir() if p.name.startswith("source.")), None)
    if orig is not None:
        shutil.copy(orig, case / orig.name)
        return True
    pages = sorted((src / "pages").glob("page-*.png")) if (src / "pages").exists() else []
    if not pages:
        return False
    if len(pages) == 1:
        shutil.copy(pages[0], case / "source.png")
        return True
    from PIL import Image
    imgs = [Image.open(p).convert("L") for p in pages]
    imgs[0].save(case / "source.pdf", save_all=True, append_images=imgs[1:], resolution=300)
    return True


def main(received: pathlib.Path, bench: pathlib.Path) -> None:
    bench.mkdir(parents=True, exist_ok=True)
    added = kept = 0
    leads = []
    for src in sorted(p for p in received.iterdir() if p.is_dir()):
        info = json.loads((src / "infos.json").read_text(encoding="utf-8")) if (src / "infos.json").exists() else {}
        after_file = src / "corrigee.musicxml"
        if not after_file.exists():
            continue
        after = voices_of(after_file)
        before = voices_of(src / "lecture.musicxml") if (src / "lecture.musicxml").exists() else {}
        title = info.get("titre", src.name)
        if not (src / "confirmee").exists():
            leads.append((src.name, title, changed(before, after) if before else None, info.get("verifiee")))
            continue
        case = bench / src.name
        if case.exists():
            kept += 1
            continue
        case.mkdir(parents=True)
        if not make_source(src, case):
            shutil.rmtree(case)
            print(f"  {src.name} : ni copie ni pages, ignorée")
            continue
        (case / "truth.json").write_text(json.dumps(after, ensure_ascii=False), encoding="utf-8")
        (case / "correction.json").write_text(json.dumps({"titre": title, "origine": info.get("origine"),
                                                          "chorale": info.get("chorale"), "date": info.get("date")},
                                                         ensure_ascii=False), encoding="utf-8")
        added += 1
        print(f"  + {src.name} : {title} ({', '.join(f'{k} {len(v)}' for k, v in after.items())} notes)")
    print(f"Banc des corrections : {added} copie(s) ajoutée(s), {kept} déjà là ({bench}).")
    if leads:
        print(f"À contrôler par AIT ({len(leads)}) — puis « touch <dossier>/confirmee » si la correction est juste :")
        for name, title, n, whole in leads:
            notes = f"{n} note(s) changée(s)" if n is not None else "lecture d'avant absente"
            print(f"  {name} : {title} — {notes}{' — déclarée vérifiée en entier par la chorale' if whole else ''}")


if __name__ == "__main__":
    args = sys.argv[1:]
    main(pathlib.Path(args[0]) if args else HOME / "corrections-recues",
         pathlib.Path(args[1]) if len(args) > 1 else HOME / "banc-corrections")
