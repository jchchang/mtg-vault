# Training the scanner's networks

`src/assets/scan-nets.bin` holds the scanner's five small neural networks and the matrix that makes a card's fingerprint.
These scripts make that file.

**New cards and sets need no training:** the daily data build adds them to the card table by itself. Train again when the
cards themselves change in a way the scanner can't follow: another font or place for the line at the bottom left, a new
stamp, a very different frame.

| File | Trains | Learns from |
|---|---|---|
| `corners.py find` | finds the card's corners in the camera's view | card pictures laid on photos, tables and other cards, in sleeves and hands, in bad light |
| `corners.py fine` | corrects the corners on the straightened card | the same, nearly straight; starts from `find` |
| `setline.py` | reads number, rarity, set code and dot or star | the bottom left of real cards, and lines drawn with a similar font |
| `symbol.py symbol` | turns the set symbol into 48 numbers | the symbols of up to 12 cards of every set |
| `symbol.py stamp` | no stamp, planeswalker mark or prerelease date | promos with stamps, and ordinary cards |
| `fingerprint.py` | the fingerprint's matrix (no network) | all card pictures, clean and as a bad camera sees them |

600 printings picked at random are left out of all of this: they are for measuring.

## Steps

Needs Node as in the main README, Python 3.10 or newer with `numpy scipy opencv-python-headless torch pillow`, and about
2 GB of disk space. No graphics card, but many processor cores: the times are from a computer with 166 of them.

```bash
W=/some/empty/folder
node scripts/scan-train/download.mjs $W             # card pictures and data from Scryfall, photos for the background
# put Montserrat[wght].ttf (Google Fonts, SIL Open Font License) into $W

python scripts/scan-train/corners.py $W find        # 35 min
python scripts/scan-train/corners.py $W fine        # 35 min, after find
python scripts/scan-train/setline.py $W             # 30 min
python scripts/scan-train/symbol.py $W symbol       # 13 min
python scripts/scan-train/symbol.py $W stamp        # 5 min
python scripts/scan-train/fingerprint.py $W         # 1 min
python scripts/scan-train/export.py $W src/assets/scan-nets.bin

npm test
npm run data                                        # makes the card table anew with the new networks (3 min)
python scripts/scan-train/frames.py $W              # three made-up camera pictures of each of the 600 cards
node scripts/scan-train/measure.mjs $W              # how many cards and versions are right, and what each clue is worth
```

One of them can be trained alone (only `fine` needs `find.pt`): `export.py` keeps the others as they are in the file.
To try the scripts out in a few minutes: `download.mjs $W --few`, and `1` (minute) after each training command.

If `measure.mjs` shows that other weights are clearly better on the half of the cards they weren't fitted on, put them
into `WEIGHTS` in `src/lib/vision/version.ts`. At last, `e2e/scan-bench.mjs` measures the whole app through a pretend camera.

The card pictures are Wizards of the Coast's: they stay on your computer, only the networks go into the repository.
