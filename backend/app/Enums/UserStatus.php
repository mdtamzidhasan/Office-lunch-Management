<?php

namespace App\Enums;

/** Account lifecycle states. Only Active can authenticate or use protected APIs. */
enum UserStatus: string
{
    case Pending = 'pending';
    case Active = 'active';
    case Rejected = 'rejected';
    case Inactive = 'inactive';
}
