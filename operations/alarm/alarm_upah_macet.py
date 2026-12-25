#!/usr/bin/env python3
"""Alarm "laporan masuk tetapi upah tidak diproses" — Wakaf Produktif (25 Des 2026).

Memeriksa HASIL, bukan server: setiap laporan perangkat harus punya catatan
wage_processing/report_v1_device_reports_<id> paling lambat --batas-menit sesudah masuk.
Karena itu alarm tetap berbunyi apa pun penyebabnya (server mati, fungsi gagal, izin berubah).
Hanya membaca koleksi publik lewat REST; tidak menulis ke Firestore.
Pesan diulang setiap --ulang-jam selama belum pulih (alarm lama hanya melapor sekali, 18 Des 2026).
Kode keluar: 0 normal/peringatan tercetak, 3 server tidak terbaca.
"""
import argparse
import datetime as dt
import json
import pathlib
import sys
import urllib.parse
import urllib.request

DASAR = 'https://firestore.googleapis.com/v1/projects/wakaf-ngantang/databases/(default)/documents/'
AWALAN = 'report_v1_device_reports_'


def ambil(koleksi, buka=urllib.request.urlopen):
    """{id: createTime} semua dokumen; isi dokumen tidak diunduh."""
    hasil, token = {}, ''
    for _ in range(50):
        url = DASAR + koleksi + '?pageSize=300&mask.fieldPaths=status'
        if token:
            url += '&pageToken=' + urllib.parse.quote(token)
        with buka(url, timeout=30) as r:
            data = json.load(r)
        for d in data.get('documents', []):
            t = dt.datetime.strptime(d['createTime'][:19], '%Y-%m-%dT%H:%M:%S')
            hasil[d['name'].rsplit('/', 1)[1]] = t.replace(tzinfo=dt.timezone.utc)
        token = data.get('nextPageToken')
        if not token:
            return hasil
    raise RuntimeError('paginasi melebihi batas')


def macet(laporan, proses, sekarang, batas_menit):
    batas = sekarang - dt.timedelta(minutes=batas_menit)
    return sorted(i for i, t in laporan.items() if t <= batas and AWALAN + i not in proses)


def main(argv=None, buka=urllib.request.urlopen, sekarang=None):
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--batas-menit', type=int, default=15)
    ap.add_argument('--ulang-jam', type=int, default=24)
    ap.add_argument('--status', required=True, help='berkas status lokal')
    a = ap.parse_args(argv)
    kini = sekarang or dt.datetime.now(dt.timezone.utc)
    berkas = pathlib.Path(a.status)
    try:
        s = json.loads(berkas.read_text())
    except (OSError, ValueError):
        s = {}
    kode = 0
    try:
        daftar = macet(ambil('device_reports', buka), ambil('wage_processing', buka), kini, a.batas_menit)
        pesan = daftar and (f'⚠️ Wakaf: {len(daftar)} laporan sudah masuk tetapi upahnya belum diproses. '
                            'Laporan aman, jangan diisi ulang; mesin upah perlu dicek.')
    except Exception as e:
        daftar, kode = ['server'], 3
        pesan = f'⚠️ Wakaf: alarm upah tidak bisa membaca server ({type(e).__name__}).'
    if not daftar:
        if s.get('lapor'):
            print('✅ Wakaf: semua laporan sudah diproses menjadi upah lagi.')
        baru = {}
    elif s.get('daftar') == daftar and kini - dt.datetime.fromisoformat(s['lapor']) < dt.timedelta(hours=a.ulang_jam):
        baru = s
    else:
        print(pesan)
        baru = {'daftar': daftar, 'lapor': kini.isoformat()}
    if baru != s:
        berkas.write_text(json.dumps(baru))
    return kode


if __name__ == '__main__':
    sys.exit(main())
