<?php

namespace Tests\Support;

/** Reads a downloaded .xlsx back the way Excel would: unzip, parse sheet1.xml into [row number => [column index => value]]. */
trait ReadsXlsx
{
    /** @return array{rows: array<int, array<int, string|int|null>>, xml: string, path: string} */
    protected function readXlsx($response): array
    {
        $path = $response->baseResponse->getFile()->getPathname();
        $zip = new \ZipArchive;
        $this->assertTrue($zip->open($path) === true, 'the download is a valid zip');
        $xml = $zip->getFromName('xl/worksheets/sheet1.xml');
        $zip->close();

        $sheet = simplexml_load_string($xml);
        $this->assertNotFalse($sheet, 'sheet XML is well formed');

        $rows = [];
        foreach ($sheet->sheetData->row as $row) {
            $cells = [];
            foreach ($row->c as $c) {
                preg_match('/^([A-Z]+)/', (string) $c['r'], $m);
                $col = 0;
                foreach (str_split($m[1]) as $ch) {
                    $col = $col * 26 + (ord($ch) - 64);
                }
                if ((string) $c['t'] === 'inlineStr') {
                    $cells[$col - 1] = (string) $c->is->t;
                } elseif (isset($c->v)) {
                    $v = (string) $c->v;
                    $cells[$col - 1] = str_contains($v, '.') ? (float) $v : (int) $v;
                } else {
                    $cells[$col - 1] = null;
                }
            }
            $max = $cells ? max(array_keys($cells)) : -1;
            $full = [];
            for ($i = 0; $i <= $max; $i++) {
                $full[] = $cells[$i] ?? null;
            }
            $rows[(int) $row['r']] = $full;
        }

        return ['rows' => $rows, 'xml' => $xml, 'path' => $path];
    }
}
