# Hub NFL data

`nfl.json` is rebuilt every 3 hours by the GitHub Action `Hub NFL data` from nflverse-data's free release files:
injuries (`injuries_<season>.csv`), snap counts (`snap_counts_<season>.csv`) and the schedule (`games.csv`).

Data: [nflverse](https://github.com/nflverse/nflverse-data), CC BY 4.0. The NFL data belongs to its owners.

The FH Football hub's relay reads this file on a timer; the hub never reads it directly.
