#!/usr/bin/env bash
# The scrape's output lives on the `data` branch, not `main`, so a schedule refresh never
# lands on the branch Vercel deploys (each push to main counts against Vercel's daily
# deployment limit, skipped builds included). `main` keeps only code plus a seed copy.
#
#   scripts/data-branch.sh pull          overlay the latest data from origin/data onto the working tree
#   scripts/data-branch.sh push "<msg>"  commit the data files this run changed since its pull to origin/data
#   scripts/data-branch.sh push "<msg>" <file>...  the same, only these files: for a job that started from the
#                                        database (scripts/job-files.mjs load), whose other files are the seed copy
set -euo pipefail
# Every file the scrape writes under public/data (combined feed, per-sport calendars, index.json and
# one folder per region) except courts.json, which the deploy builds fresh; plus the run state.
# Listed after fetching, so files that only exist on the data branch are included.
data_files() {
  # (|| true: before the first push there's no data branch, and under pipefail that would end the list)
  { find public/data -type f 2>/dev/null || true; git ls-tree -r --name-only origin/data -- public/data 2>/dev/null || true; } \
    | { grep -v '/courts\.json$' || true; } | sort -u
  echo data/watch.json
  echo data/health.json
  echo data/moved.json
}
# Pulled but never pushed: the page cache (other sites' pages, 9 MB gzipped) and the organizers' pictures
# (32 MB) live in GitHub's Actions cache now (scrape.yml, #330). The branch's last copies stay as the
# stand-in when that cache is empty.
NOT_PUSHED='^public/data/(page-cache\.json$|avatars/)'
# Vercel reads vercel.json from the commit it is about to build, so the data branch carries
# main's copy: its git.deploymentEnabled turns the data branch off. Pushed, never pulled.
CONFIG=(vercel.json)
# The data commit this checkout pulled, so push can tell the files this run changed from the rest.
BASE="$(git rev-parse --git-dir)/skelly-data-base"
cmd=${1:-}

case "$cmd" in
  pull)
    if git fetch -q origin data 2>/dev/null; then
      git rev-parse origin/data > "$BASE"
      FILES=(); while IFS= read -r f; do FILES+=("$f"); done < <(data_files) # (no mapfile: macOS ships bash 3.2)
      for f in "${FILES[@]}"; do
        if git cat-file -e "origin/data:$f" 2>/dev/null; then
          mkdir -p "$(dirname "$f")"
          git show "origin/data:$f" > "$f"
        fi
      done
      # The home runner's results (lib/offsite.js): read here, never pushed by this script, so a
      # refresh can't overwrite a newer result the home runner committed meanwhile.
      while IFS= read -r f; do mkdir -p "$(dirname "$f")"; git show "origin/data:$f" > "$f"; done \
        < <(git ls-tree -r --name-only origin/data -- data/offsite 2>/dev/null || true)
      echo "Overlaid data from origin/data ($(git rev-parse --short origin/data))."
    else
      echo "No data branch yet; using the seed copy on this checkout."
    fi
    ;;
  push)
    msg=${2:?commit message required}
    git fetch -q origin data 2>/dev/null || true
    FILES=("${@:3}")
    if [ $# -lt 3 ]; then while IFS= read -r f; do FILES+=("$f"); done < <(data_files); fi # (no mapfile: macOS ships bash 3.2)
    # Only what this run changed since its pull goes back. A refresh takes ten minutes; writing back
    # the files it only read put 11-day-old markets over the ones the weekly extract had pushed
    # meanwhile (#448). Without a pull first, every data file is this run's own.
    base=$(cat "$BASE" 2>/dev/null || true)
    if [ -n "$base" ] && ! git cat-file -e "$base^{commit}" 2>/dev/null; then base=""; fi
    blob() { git rev-parse -q --verify "$1:$2" 2>/dev/null || true; }
    tmp=$(mktemp -d); changed=()
    for f in "${FILES[@]}" "${CONFIG[@]}"; do
      [ -f "$f" ] || continue
      if [[ "$f" =~ $NOT_PUSHED ]]; then continue; fi
      if [ -n "$base" ] && [ "$f" != vercel.json ] && [ "$(git hash-object --no-filters "$f")" = "$(blob "$base" "$f")" ]; then continue; fi
      mkdir -p "$tmp/$(dirname "$f")"; cp "$f" "$tmp/$f"; changed+=("$f")
    done
    [ ${#changed[@]} -gt 0 ] || { echo "Data unchanged."; exit 0; }
    repo=$(pwd)
    wt=$(mktemp -d)/data
    trap 'cd "$repo"; git worktree remove --force "$wt" >/dev/null 2>&1 || true' EXIT
    if git fetch -q origin data 2>/dev/null; then
      git worktree add -q -B data "$wt" origin/data
    else
      git worktree add -q --orphan -b data "$wt"
    fi
    cd "$wt"
    for attempt in 1 2 3; do
      cp -R "$tmp/." .
      git add -- "${changed[@]}"
      if git diff --cached --quiet; then echo "Data unchanged."; exit 0; fi
      git commit -q -m "$msg"
      if git push -q origin data; then
        # Both this run and another wrote the same file since the pull: this run's copy stands; say so.
        if [ -n "$base" ]; then
          for f in "${changed[@]}"; do
            was=$(blob "$base" "$f"); before=$(blob HEAD~1 "$f")
            if [ "$f" != vercel.json ] && [ "$before" != "$was" ] && [ "$before" != "$(blob HEAD "$f")" ]; then
              echo "::warning::$f was also changed by another run since this one's pull; this run's copy was kept."
            fi
          done
        fi
        echo "Pushed data: $(git rev-parse --short HEAD)"; exit 0
      fi
      # Someone pushed first: start again from theirs, with only this run's files on top.
      git fetch -q origin data && git reset -q --hard origin/data
    done
    echo "Could not push the data branch" >&2; exit 1
    ;;
  *)
    echo "usage: $0 pull | push <message> [file...]" >&2; exit 2
    ;;
esac
