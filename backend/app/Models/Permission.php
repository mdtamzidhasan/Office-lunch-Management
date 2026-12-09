<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

/** One action the code can authorise. The catalogue is code-defined (App\Support\Permissions). */
class Permission extends Model
{
    protected $guarded = ['*'];

    protected function casts(): array
    {
        return ['id' => 'integer'];
    }
}
