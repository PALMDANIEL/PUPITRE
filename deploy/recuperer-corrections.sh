#!/bin/zsh
# Corrections partagées par les chorales (case « Envoyer ma correction à AIT » de l'éditeur de notes) : récupérées du
# serveur Pupitre en une seule connexion SSH, dans ~/pupitre/corrections-recues (jamais dans Git : ce sont des copies
# d'œuvres protégées). Seules les nouvelles sont ajoutées. Ensuite, sur le Mac :
#   1. contrôler TOUTE la partition corrigée à côté de la copie (engine/bench/epreuve.py) ; l'éditeur ne change que la
#      hauteur des notes : notes oubliées et rythmes se complètent dans MuseScore (corrigee.musicxml remplacé) ;
#   2. quand elle est entièrement juste : créer un fichier « confirmee » dans son dossier (touch …/confirmee) ;
#   3. ~/pupitre/engine/.venv/bin/python3 engine/bench/importer_corrections.py  → banc privé ~/pupitre/banc-corrections
#   zsh deploy/recuperer-corrections.sh
set -euo pipefail
DEST=${DEST:-$HOME/pupitre/corrections-recues}
mkdir -p "$DEST"
WORK=$(mktemp -d)
trap 'rm -rf "${WORK:?}"' EXIT
ssh -o ConnectTimeout=20 ubuntu@102.204.24.173 '
  c=$(sudo docker ps --filter "label=com.docker.compose.service=pupitre" --format "{{.Names}}" | head -1)
  sudo docker exec "$c" sh -c "cd /data && if [ -d corrections ]; then tar cf - --exclude=\".compte-*\" corrections; fi"' > "$WORK/corrections.tar"
if [[ ! -s "$WORK/corrections.tar" ]]; then
  echo "Aucune correction partagée sur le serveur pour l'instant."
  exit 0
fi
tar xf "$WORK/corrections.tar" -C "$WORK"
n=0
for d in "$WORK"/corrections/*(N/); do
  [[ -e "$DEST/${d:t}" ]] && continue
  mv "$d" "$DEST/${d:t}"
  n=$((n + 1))
done
echo "$n correction(s) nouvelle(s) dans $DEST ($(ls -d "$DEST"/*(N/) | wc -l | tr -d ' ') en tout)."
