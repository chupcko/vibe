# Chord Metronome

A metronome that clicks every beat and highlights the chord to play.

## Run

```sh
python3 -m http.server 8000
```

Then open `http://localhost:8000/` in a browser.

## Song file format (`song.cm`)

```text
# My Song
tempo = 100
time = 4/4
: Intro
Dm D7 | Am | A7 | Gm
{
  $ tempo = 110
  Am | G | F | E
} 3
```

- `tempo = N` sets the default tempo in BPM (editable in the UI).
- `time = X/Y` sets beats per bar and is shown in the UI (not editable).
  `time = 3+2+2/8` groups the beats 3+2+2 with a small accent on each
  group start.
- A line starting with `#` is the song title (the first one wins) and
  is shown above the bars. Every other `#` line is ignored.
- A line starting with `:` is a section label (`Intro`, `A`, `B`, ...),
  drawn as a smaller full-width rectangle above its rows.
- Each other line is one row. `|` splits the row into bars; a row shows
  exactly as many bars as the line has (`Am | C` shows two boxes).
- Each bar holds as many beats as the top number of the time signature
  in effect for its row. Chords inside a bar are separated by spaces and
  split the bar's beats equally with a dashed divider, e.g. `Dm D7`
  sounds `Dm` for two beats and `D7` for two beats. `(Dm)2 Am Gm`
  holds `Dm` for two beats, `Am` and `Gm` for one each.
- A line starting with `$` holds settings (`$ tempo = 110`,
  `$ time = 3/4`), alone or combined. Settings apply to following rows
  until the next change, even inside loops. Without any `$` line, tempo
  is 120 and time is 4/4.
- A `{` ... `} N` block repeats its rows N times; blocks nest. Looped
  rows are shown once, marked with `×N`; while playing, the badge shows
  the live pass (e.g. `2/3`).
- `@` lines only count before the first row: `@ countin = 1` plays one
  count-in bar before the song, shown as an empty Count-in section,
  `@ loop = true` turns looping on (or off with `false`). The Count-in
  checkbox follows the file and can turn the count-in off.
- Songs live in the `songs` folder as `.cm` files. After
  adding songs, run `python3 build_index.py` to rebuild
  `songs/index.json`; the page lists them as links in the song input
  section.
- A song can also be loaded by pasting its text, opening a local file,
  or fetching it from a URL (the remote server must allow reads).
- Bars are separated by `|`. Each bar shows one cell per beat with thin
  dividers; chords inside a bar are separated by spaces or commas, split
  the bar into equal parts, and their boundaries are drawn thicker.
- The active chord part is green. Each field has a thin line at its
  bottom that fills smoothly while its beats play, with a tick mark
  for every beat.
- `Loop` restarts from the first bar when the song ends.
- Keyboard: `Space` plays/stops, `0` rewinds and plays from the beginning,
  `Left`/`Right` moves one whole bar, `Shift`+`Left`/`Right` jumps to
  the start of the previous/next row, `+`/`-` turns the tempo up/down.
- Clicking a field jumps to its beat.
