#!/bin/bash
# animated gif -> animated avif test for olcAVIF
set -e
UA="olcAVIF-ci/1.0 (contact: repo)"
T=$(curl -s -A "$UA" "https://commons.wikimedia.org/w/api.php?action=query&list=search&srsearch=animated%20gif&srnamespace=6&format=json&srlimit=20" \
  | python3 -c "
import json,sys
d=json.load(sys.stdin)
for r in d['query']['search']:
    if r['size']>150000 and r['title'].lower().endswith('.gif'):
        print(r['title']); break
")
echo "picked: $T"
FP="https://commons.wikimedia.org/wiki/Special:FilePath/$(python3 -c "import urllib.parse,sys;print(urllib.parse.quote(sys.argv[1]))" "$T")"
ENC=$(python3 -c "import urllib.parse,sys;print(urllib.parse.quote(sys.argv[1],''))" "$FP")
curl -s -o /tmp/anim.avif -D /tmp/anim.h "http://127.0.0.1:8807/img?u=$ENC"
ls -l /tmp/anim.avif
file /tmp/anim.avif
grep -iE "x-olc" /tmp/anim.h
python3 -c "
data=open('/tmp/anim.avif','rb').read()
print('animated avif (avis brand):', b'avis' in data[:32])"
