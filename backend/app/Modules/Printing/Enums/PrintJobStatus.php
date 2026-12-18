<?php

namespace App\Modules\Printing\Enums;

enum PrintJobStatus: string
{
    case PENDING = 'pending';
    case QUEUED = 'queued';
    case CLAIMED = 'claimed';
    case PROCESSING = 'processing';
    case PRINTED = 'printed';
    case FAILED = 'failed';
    case DEAD_LETTER = 'dead_letter';
    case EXPIRED = 'expired';
    case CANCELLED = 'cancelled';
}
