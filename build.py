#!/usr/bin/env python3
"""Source-first build recovered from the deployed v1.0.64 bundle."""
from __future__ import annotations
import argparse, json, subprocess, zipfile
from pathlib import Path
import xml.etree.ElementTree as ET

ROOT=Path(__file__).resolve().parent
VERSION='1.0.71'
PACKAGE_FILES=['extension.vsomanifest','[Content_Types].xml','extension.vsixmanifest',
               'gs40-core.js','app.js','index.html','vendor/msal-browser.min.js',
               'vendor/SDK.min.js','images/icon.png']
RUNTIME_FILES=['src/gs53-order.js','src/gs40-runtime.js','src/gs41-runtime.js',
               'src/gs43-schedules.js','src/gs44-session.js','src/gs45-mentions.js',
               'src/gs46-board.js','src/gs66-storage.js','src/gs66-ui.js']
SOURCE_FILES=['src/app-main.js',*RUNTIME_FILES,'src/gs40-core.js']
TESTS=['gs65-checklist-expansion.test.cjs','gs66-storage.test.cjs','gs66-ui.test.cjs','gs69-board.test.cjs','gs70-board.test.cjs']
ANCHOR='init();\n\n// Install static action help'

def build(out:Path,tests:bool=True):
    if (ROOT/'extension').exists():
        raise RuntimeError('Legacy extension/ tree found: remove or archive it before building.')
    source=(ROOT/'src/app-main.js').read_bytes().decode('utf-8')
    runtime='\n'.join((ROOT/f).read_bytes().decode('utf-8') for f in RUNTIME_FILES)
    core=(ROOT/'src/gs40-core.js').read_bytes()
    assert source.count(ANCHOR)==1,'Application insertion point changed'
    app=source.replace(ANCHOR,f'\n/* BEGIN generated v{VERSION} runtime */\n'+runtime+f'\n/* END generated v{VERSION} runtime */\n\n'+ANCHOR)
    (ROOT/'app.js').write_bytes(app.encode('utf-8'))
    (ROOT/'gs40-core.js').write_bytes(core)
    html=(ROOT/'index.html').read_text(encoding='utf-8')
    assert f"const DIAG_VERSION='{VERSION}'" in app
    assert f'id="gsHeaderVersion">v{VERSION}</span>' in html
    assert html.count('src="app.js" type="module"')==1
    assert html.count('src="gs40-core.js"')==1
    vsom=json.loads((ROOT/'extension.vsomanifest').read_text(encoding='utf-8'))
    assert vsom['version']==VERSION,'ADO extension version mismatch'
    xml=ET.fromstring((ROOT/'extension.vsixmanifest').read_bytes())
    ns={'v':'http://schemas.microsoft.com/developer/vsx-schema/2011'}
    identity=xml.find('v:Metadata/v:Identity',ns)
    assert identity is not None and identity.attrib['Version']==VERSION,'VSIX version mismatch'
    assert identity.attrib['Id']=='global-sprints' and identity.attrib['Publisher']=='PlugNPlayConsultants'
    assets={a.attrib.get('Path') for a in xml.findall('v:Assets/v:Asset',ns)}
    assert all(rel in assets for rel in ['app.js','gs40-core.js','index.html']),'Unaddressable required UI asset'
    assert all((ROOT/f).is_file() for f in PACKAGE_FILES),'Missing VSIX asset'
    if tests:
        for cmd in [['node','--check','app.js'],['node','--check','gs40-core.js'],*(['node',test] for test in TESTS)]:
            subprocess.run(cmd,cwd=ROOT,check=True)
    out=out.resolve();out.parent.mkdir(parents=True,exist_ok=True)
    with zipfile.ZipFile(out,'w',compression=zipfile.ZIP_DEFLATED,compresslevel=9) as z:
        for rel in PACKAGE_FILES:z.write(ROOT/rel,rel)
    with zipfile.ZipFile(out) as z:
        assert z.testzip() is None,'Damaged VSIX file'
        assert sorted(z.namelist())==sorted(PACKAGE_FILES),'Unexpected VSIX contents'
        for rel in PACKAGE_FILES:assert z.read(rel)==(ROOT/rel).read_bytes(),f'Packaged asset mismatch: {rel}'
    print(f'PASS: v{VERSION} source-first build; {len(TESTS) if tests else 0} focused regression test file(s); {len(PACKAGE_FILES)} verified VSIX entries; {out.stat().st_size} bytes')

if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('--out',type=Path,default=Path(f'PlugNPlayConsultants.global-sprints-{VERSION}.vsix'))
    parser.add_argument('--skip-tests',action='store_true')
    args=parser.parse_args()
    build(args.out,not args.skip_tests)
