"""Uji luring alarm upah macet; tanpa jaringan produksi."""
import contextlib
import datetime as dt
import io
import json
import pathlib
import sys
import tempfile
import unittest

sys.path.insert(0, str(pathlib.Path(__file__).parent))
import alarm_upah_macet as a  # noqa: E402

T0 = dt.datetime(2026, 12, 25, 13, 0, tzinfo=dt.timezone.utc)


def server(laporan, proses):
    def buka(url, timeout):
        isi = laporan if '/device_reports?' in url else {a.AWALAN + i: t for i, t in proses.items()}
        return io.BytesIO(json.dumps({'documents': [
            {'name': 'x/' + i, 'createTime': t.strftime('%Y-%m-%dT%H:%M:%S.123Z')} for i, t in isi.items()]}).encode())
    return buka


class Uji(unittest.TestCase):
    def setUp(self):
        d = tempfile.TemporaryDirectory()
        self.addCleanup(d.cleanup)
        self.st = d.name + '/s.json'

    def jalan(self, buka, jam=0):
        o = io.StringIO()
        with contextlib.redirect_stdout(o):
            k = a.main(['--status', self.st], buka, T0 + dt.timedelta(hours=jam))
        return k, o.getvalue()

    def test_normal_dan_baru_masuk_diam(self):
        lama, baru = T0 - dt.timedelta(hours=1), T0 - dt.timedelta(minutes=5)
        self.assertEqual(self.jalan(server({'lap_a': lama, 'lap_b': baru}, {'lap_a': lama})), (0, ''))

    def test_macet_berbunyi_berulang_harian_lalu_pulih(self):
        lama = T0 - dt.timedelta(hours=1)
        mati, pulih = server({'lap_a': lama}, {}), server({'lap_a': lama}, {'lap_a': lama})
        self.assertIn('1 laporan', self.jalan(mati)[1])
        self.assertEqual(self.jalan(mati, 1)[1], '')
        self.assertIn('1 laporan', self.jalan(mati, 25)[1])
        self.assertIn('✅', self.jalan(pulih, 26)[1])
        self.assertEqual(self.jalan(pulih, 27)[1], '')

    def test_server_tidak_terbaca_berbunyi(self):
        def putus(url, timeout):
            raise OSError
        k, o = self.jalan(putus)
        self.assertEqual(k, 3)
        self.assertIn('tidak bisa membaca', o)


if __name__ == '__main__':
    unittest.main()
