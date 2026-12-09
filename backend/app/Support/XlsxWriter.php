<?php

namespace App\Support;

use RuntimeException;
use ZipArchive;

/**
 * A tiny, dependency-free .xlsx writer (one sheet) built on ZipArchive.
 *
 * Text is always written as an inline STRING, never as a formula, so a name such as "=1+1"
 * stays plain text in Excel (no formula injection) and does not need to be altered. Numbers are
 * written as numbers. Unicode (Bangla) is preserved.
 */
class XlsxWriter
{
    public const STYLE_NORMAL = 0;
    public const STYLE_BOLD = 1;
    public const STYLE_HEADER = 2;   // bold, light-green fill, centred, wrapped
    public const STYLE_CENTER = 3;
    public const STYLE_TOTAL = 4;    // bold, top border

    /** @var list<array{cells:list<mixed>,style:int}> */
    private array $rows = [];

    private ?array $freeze = null;

    /** @var list<float> */
    private array $widths = [];

    public function __construct(private readonly string $sheetName = 'Sheet1')
    {
    }

    /** @param list<mixed> $cells string|int|float|null; per-row style, or per-cell via ['v'=>..,'s'=>..] */
    public function addRow(array $cells, int $style = self::STYLE_NORMAL): int
    {
        $this->rows[] = ['cells' => $cells, 'style' => $style];

        return count($this->rows); // 1-based row number
    }

    /** Freeze the first $columns columns and every row up to and including $row. */
    public function freeze(int $columns, int $row): self
    {
        $this->freeze = [$columns, $row];

        return $this;
    }

    /** @param list<float> $widths character widths per column */
    public function widths(array $widths): self
    {
        $this->widths = $widths;

        return $this;
    }

    /** Writes the file and returns its path (the caller deletes it). */
    public function save(): string
    {
        $path = tempnam(sys_get_temp_dir(), 'xlsx');
        $zip = new ZipArchive;
        if ($zip->open($path, ZipArchive::OVERWRITE) !== true) {
            throw new RuntimeException('Could not create the Excel file.');
        }
        $zip->addFromString('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>');
        $zip->addFromString('_rels/.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>');
        $zip->addFromString('xl/workbook.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="'.$this->esc($this->safeSheetName()).'" sheetId="1" r:id="rId1"/></sheets></workbook>');
        $zip->addFromString('xl/_rels/workbook.xml.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>');
        $zip->addFromString('xl/styles.xml', $this->styles());
        $zip->addFromString('xl/worksheets/sheet1.xml', $this->sheet());
        $zip->close();

        return $path;
    }

    private function safeSheetName(): string
    {
        return mb_substr(preg_replace('/[\\\\\/?*\[\]:]/u', ' ', $this->sheetName), 0, 31) ?: 'Sheet1';
    }

    private function styles(): string
    {
        return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
            .'<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>'
            .'<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFDCEBE6"/><bgColor indexed="64"/></patternFill></fill></fills>'
            .'<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left/><right/><top style="medium"><color rgb="FF27524B"/></top><bottom/><diagonal/></border></borders>'
            .'<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'
            .'<cellXfs count="5">'
            .'<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'
            .'<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>'
            .'<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>'
            .'<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment horizontal="center"/></xf>'
            .'<xf numFmtId="0" fontId="1" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1"/>'
            .'</cellXfs></styleSheet>';
    }

    private function sheet(): string
    {
        $xml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">';

        if ($this->freeze) {
            [$cols, $row] = $this->freeze;
            $top = $this->col($cols + 1).($row + 1);
            $xml .= '<sheetViews><sheetView workbookViewId="0"><pane xSplit="'.$cols.'" ySplit="'.$row.'" topLeftCell="'.$top.'" activePane="bottomRight" state="frozen"/></sheetView></sheetViews>';
        }
        if ($this->widths) {
            $xml .= '<cols>';
            foreach ($this->widths as $i => $w) {
                $n = $i + 1;
                $xml .= '<col min="'.$n.'" max="'.$n.'" width="'.$w.'" customWidth="1"/>';
            }
            $xml .= '</cols>';
        }

        $xml .= '<sheetData>';
        foreach ($this->rows as $i => $row) {
            $r = $i + 1;
            $xml .= '<row r="'.$r.'">';
            foreach (array_values($row['cells']) as $c => $cell) {
                $style = $row['style'];
                if (is_array($cell)) {
                    $style = $cell['s'] ?? $style;
                    $cell = $cell['v'] ?? null;
                }
                if ($cell === null || $cell === '') {
                    if ($style !== self::STYLE_NORMAL) {
                        $xml .= '<c r="'.$this->col($c + 1).$r.'" s="'.$style.'"/>';
                    }

                    continue;
                }
                $ref = $this->col($c + 1).$r;
                if (is_int($cell) || is_float($cell)) {
                    $xml .= '<c r="'.$ref.'" s="'.$style.'"><v>'.$cell.'</v></c>';
                } else {
                    $xml .= '<c r="'.$ref.'" s="'.$style.'" t="inlineStr"><is><t xml:space="preserve">'.$this->esc((string) $cell).'</t></is></c>';
                }
            }
            $xml .= '</row>';
        }

        return $xml.'</sheetData></worksheet>';
    }

    /** 1 -> A, 27 -> AA */
    private function col(int $n): string
    {
        $s = '';
        while ($n > 0) {
            $n--;
            $s = chr(65 + ($n % 26)).$s;
            $n = intdiv($n, 26);
        }

        return $s;
    }

    /** XML-escape and drop characters XML 1.0 forbids (they would make Excel report a damaged file). */
    private function esc(string $value): string
    {
        $value = preg_replace('/[^\x{9}\x{A}\x{D}\x{20}-\x{D7FF}\x{E000}-\x{FFFD}\x{10000}-\x{10FFFF}]/u', '', $value) ?? '';

        return htmlspecialchars($value, ENT_XML1 | ENT_QUOTES, 'UTF-8');
    }
}
