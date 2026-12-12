#!/bin/bash
# usage: render.sh name  -> commons-N.png at 2160x2700
google-chrome --headless=new --disable-gpu --no-sandbox --hide-scrollbars --allow-file-access-from-files --force-device-scale-factor=2 --window-size=1080,1350 --virtual-time-budget=3000 --screenshot=/workspace/commons-post/$2 file:///workspace/commons-post/$1 2>/dev/null
python3 -c "from PIL import Image;im=Image.open('/workspace/commons-post/$2');print('$2',im.size)"
