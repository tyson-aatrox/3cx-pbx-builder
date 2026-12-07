#!/usr/bin/env python3
"""Read-only, credential-safe comparison of two 3CX ZIP backups."""
import argparse, collections, hashlib, json, re, zipfile
from pathlib import Path
import xml.etree.ElementTree as ET

SENSITIVE = re.compile(r'password|secret|token|auth|provision|phone|device|mac|cert|key', re.I)

def inspect(path):
    with zipfile.ZipFile(path) as z:
        corrupt=z.testzip()
        if corrupt: raise ValueError(f'Corrupt ZIP member: {corrupt}')
        members={i.filename: i for i in z.infolist() if not i.is_dir()}
        db=next((n for n in members if re.fullmatch(r'\d+Db\.xml', n, re.I)),None)
        result={'archive':str(Path(path).name),'archive_bytes':Path(path).stat().st_size,'member_count':len(members), 'uncompressed_bytes':sum(i.file_size for i in members.values()),'member_names':members,'db':db,'security_tags':{},'tag_counts':{}}
        if db:
            root=ET.fromstring(z.read(db)); counts=collections.Counter(e.tag.split('}')[-1] for e in root.iter())
            result['tag_counts']=dict(counts)
            result['security_tags']={k:v for k,v in counts.items() if SENSITIVE.search(k)}
        return result

def main():
    p=argparse.ArgumentParser(description='Compare original 3CX backup vs generated archive without exposing credential values')
    p.add_argument('original');p.add_argument('generated');p.add_argument('--json',action='store_true');a=p.parse_args()
    x,y=inspect(a.original),inspect(a.generated)
    missing=sorted(set(x['member_names'])-set(y['member_names']))
    added=sorted(set(y['member_names'])-set(x['member_names']))
    changed=sorted(n for n in set(x['member_names'])&set(y['member_names']) if (x['member_names'][n].CRC,x['member_names'][n].file_size)!=(y['member_names'][n].CRC,y['member_names'][n].file_size))
    missing_tags={k:v-y['tag_counts'].get(k,0) for k,v in x['tag_counts'].items() if v>y['tag_counts'].get(k,0)}
    summary={'original_bytes':x['archive_bytes'],'generated_bytes':y['archive_bytes'],'original_members':x['member_count'],'generated_members':y['member_count'],'missing_member_count':len(missing),'added_member_count':len(added),'changed_member_count':len(changed),'original_uncompressed_bytes':x['uncompressed_bytes'],'generated_uncompressed_bytes':y['uncompressed_bytes'],'original_security_tag_counts':x['security_tags'],'generated_security_tag_counts':y['security_tags'],'reduced_xml_tag_counts':missing_tags,'result':'REVIEW REQUIRED' if missing or changed or missing_tags else 'No deletions detected (not equivalent to verified restore safety)'}
    if a.json: print(json.dumps(summary,indent=2))
    else:
        print(json.dumps({k:v for k,v in summary.items() if k not in ('original_security_tag_counts','generated_security_tag_counts','reduced_xml_tag_counts')},indent=2))
        print('Missing archive members (first 25; names only):',*missing[:25],sep='\n  ')
        print('Reduced XML tag counts:',json.dumps(missing_tags,indent=2))
        print('Sensitive-tag counts (names and counts only):',json.dumps({'original':x['security_tags'],'generated':y['security_tags']},indent=2))
    return 2 if summary['result']=='REVIEW REQUIRED' else 0

if __name__=='__main__': raise SystemExit(main())
