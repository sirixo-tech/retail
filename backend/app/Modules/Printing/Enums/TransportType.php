<?php

namespace App\Modules\Printing\Enums;

enum TransportType: string
{
    case AGENT = 'agent';
    case NETWORK = 'network';
    case USB = 'usb';
    case BLUETOOTH = 'bluetooth';
    case SERIAL = 'serial';
    case SPOOLER = 'spooler';
    case BROWSER_RAW = 'browser_raw';
    case BROWSER_DIALOG = 'browser_dialog';
    case CLOUD = 'cloud';
}
