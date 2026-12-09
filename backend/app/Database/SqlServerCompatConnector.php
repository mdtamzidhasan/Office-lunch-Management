<?php

namespace App\Database;

use Illuminate\Database\Connectors\SqlServerConnector;
use PDO;

/**
 * pdo_sqlsrv 5.11.0-beta1 (the build installed on the dev machine) rejects
 * PDO::ATTR_STRINGIFY_FETCHES at construction time with
 * "SQLSTATE[IMSSP]: An invalid attribute was designated on the PDO object",
 * whatever its value. Laravel always sends that option, so we drop it.
 *
 * Side effect: the driver's own default applies (numeric columns come back as
 * strings), so models must cast numeric/boolean/decimal attributes explicitly.
 */
class SqlServerCompatConnector extends SqlServerConnector
{
    public function __construct()
    {
        unset($this->options[PDO::ATTR_STRINGIFY_FETCHES]);
    }
}
