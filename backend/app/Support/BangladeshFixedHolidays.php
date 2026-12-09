<?php

namespace App\Support;

/**
 * National days that fall on the SAME date every year. An Admin can add them with one click
 * (never automatically). Festivals whose dates move each year (Eid, Buddha Purnima, Durga Puja,
 * Ashura ...) are deliberately NOT here: they are announced by the government each year and the
 * Admin enters them by hand.
 */
final class BangladeshFixedHolidays
{
    /** @return array<string, string> Y-m-d => name */
    public static function for(int $year): array
    {
        return [
            sprintf('%04d-02-21', $year) => 'International Mother Language Day (Shaheed Dibash)',
            sprintf('%04d-03-26', $year) => 'Independence Day',
            sprintf('%04d-04-14', $year) => 'Bengali New Year (Pohela Boishakh)',
            sprintf('%04d-05-01', $year) => 'May Day',
            sprintf('%04d-12-16', $year) => 'Victory Day',
            sprintf('%04d-12-25', $year) => 'Christmas Day',
        ];
    }
}
