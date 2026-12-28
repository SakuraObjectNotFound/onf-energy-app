# SPDX-FileCopyrightText: 2026 object not found
# SPDX-License-Identifier: MIT

"""使用 Android SDK 35 将巡站前端打包为审核 APK。"""
from pathlib import Path
import argparse, os, secrets, shutil, subprocess, tempfile, zipfile

root=Path(__file__).resolve().parent
parser=argparse.ArgumentParser()
sdk=Path(os.environ.get('ANDROID_HOME',os.environ.get('ANDROID_SDK_ROOT','sdk')))
parser.add_argument('--tools',type=Path,default=sdk/'build-tools'/'35.0.0')
parser.add_argument('--platform',type=Path,default=sdk/'platforms'/'android-35'/'android.jar')
args=parser.parse_args()
platform=args.platform.resolve()
dist=root.parent/'dist'
if not platform.is_file() or not (dist/'index.html').is_file():
    parser.error('Build dist first. Supply ANDROID_HOME or --tools and --platform Android SDK paths.')

def android(name):
    tool=shutil.which(name,path=str(args.tools.resolve()))
    if not tool: raise SystemExit('Missing Android build tool '+name)
    return tool

def run(*argv,env=None):
    subprocess.run(list(map(str,argv)),check=True,env=env)

out=root/'build'
out.mkdir(exist_ok=True)
apk=out/'onf-energy-rounds-review.apk'
with tempfile.TemporaryDirectory(prefix='onf-energy-apk-') as tmp:
    work=Path(tmp)
    classes=work/'classes'
    classes.mkdir()
    assets=work/'assets'
    # APK 直接读取本地资源，不需要预压缩副本或离线脚本。
    shutil.copytree(dist, assets, ignore=shutil.ignore_patterns('*.gz','sw.js','onf.svg'))
    run(android('aapt2'),'compile','--dir',root/'res','-o',work/'res.zip')
    run(android('aapt2'),'link','-I',platform,'--manifest',root/'AndroidManifest.xml','-A',assets,
        '-o',work/'base.apk',work/'res.zip')
    run('javac','--release','11','-encoding','UTF-8','-classpath',platform,'-d',classes,root/'src'/'RoundsActivity.java')
    run(android('d8'),'--lib',platform,'--min-api','26','--output',work,*classes.rglob('*.class'))
    with zipfile.ZipFile(work/'base.apk','a') as archive:
        archive.write(work/'classes.dex','classes.dex')
        assert 'assets/index.html' in archive.namelist()
    run(android('zipalign'),'-f','4',work/'base.apk',work/'aligned.apk')
    # 临时签名只用于审核，不可用于正式发布。
    key=work/'review.p12'
    env=dict(os.environ, ONF_EPHEMERAL=secrets.token_hex(24))
    run('keytool','-genkeypair','-alias','review','-keyalg','RSA','-keysize','3072',
        '-dname','CN=ONF Energy Local Review','-validity','90','-keystore',key,
        '-storepass:env','ONF_EPHEMERAL','-noprompt',env=env)
    run(android('apksigner'),'sign','--ks',key,'--ks-pass','env:ONF_EPHEMERAL',
        '--out',apk,work/'aligned.apk',env=env)
    run(android('apksigner'),'verify','--verbose',apk)
print('Review build:',apk)
