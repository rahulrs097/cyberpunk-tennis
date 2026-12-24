# Where the steps leave their files for each other (WORK) and for the game (WORK/out)
import os
WORK = os.environ.get('PLAYERS_WORK', '/tmp/players-work').rstrip('/') + '/'
os.makedirs(WORK + 'out', exist_ok=True)
