#!/usr/bin/env python3
"""Rebuild the six synthetic CSV fixtures; no source records are read.

Run from any directory with Python's standard library:
    python3 scripts/make-dummy-data.py

Names, biographies, overseas geography, ships, ports and cases are invented.
Tasmanian town coordinates are approximate map anchors, not historical claims.
The gazetteer includes three invented ports for drawing the example routes.
"""

from __future__ import annotations

import csv
import random
from datetime import date, timedelta
from pathlib import Path


SEED = 724193
DESTINATION = Path(__file__).resolve().parents[1] / "fixtures" / "dummy"
HEADERS = {
    "people": "person_id,name,gender,birth_year,birth_place,birth_country,trade,religion,literacy",
    "officials": "official_id,name,position,jurisdiction,appointed_date,birth_year,birth_place,prior_place,prior_role,prior_from,prior_to,arrived_year,death_place,death_date,source",
    "voyages": "voyage_id,ship_name,rig,tonnage,master,surgeon,departure_port,departure_country,departure_date,route,arrival_port,arrival_colony,arrival_date,days_at_sea,embarked_male,embarked_female,deaths",
    "trials": "person_id,trial_place,trial_county,trial_country,lat,lon,trial_date,offence,sentence",
    "journeys": "person_id,voyage_id,embarkation_date,arrival_date,intercolonial",
    "offences": "person_id,person_name,date,place,district,official,lat,lon,description,source",
}
MONTHS = (
    "January", "February", "March", "April", "May", "June",
    "July", "August", "September", "October", "November", "December",
)
GIVEN = (
    "Avelune", "Belvori", "Cadrinel", "Delvessa", "Evrilo",
    "Fenvira", "Galveth", "Helvori", "Istrenna", "Jolvian",
    "Kelvessa", "Luravel", "Melvori", "Nelvessa", "Orvilo",
    "Pelveth", "Quenvara", "Relvori", "Selvessa", "Telvian",
)
FAMILY = (
    "Amberquill", "Brindlefern", "Cindermere", "Dapplewick", "Emberloft",
    "Fablecroft", "Glimmerholt", "Hushwillow", "Ivoryfen", "Juniperweft",
    "Kestrelglass", "Lanternbough", "Moonthistle", "Nettlequay",
)
COUNTRIES = ("Lumenreach", "Veloria", "Brindlemark", "Asterfell")
TOWNS = (
    ("Hobart Town", -42.882, 147.327),
    ("Launceston", -41.434, 147.138),
    ("Richmond", -42.735, 147.438),
    ("Oatlands", -42.299, 147.371),
    ("Campbell Town", -41.929, 147.493),
    ("Ross", -42.027, 147.491),
    ("Bothwell", -42.385, 147.006),
    ("New Norfolk", -42.782, 147.061),
    ("Evandale", -41.570, 147.203),
    ("Longford", -41.595, 147.122),
    ("Westbury", -41.527, 146.831),
    ("Deloraine", -41.525, 146.657),
    ("George Town", -41.107, 146.824),
    ("Swansea", -42.125, 148.076),
    ("Sorell", -42.783, 147.563),
    ("Port Arthur", -43.148, 147.851),
    ("Hamilton", -42.558, 146.831),
    ("Fingal", -41.638, 147.972),
    ("St Marys", -41.580, 148.187),
    ("Bicheno", -41.875, 148.304),
    ("Triabunna", -42.509, 147.912),
    ("Kempton", -42.531, 147.200),
    ("Pontville", -42.681, 147.266),
    ("Perth", -41.576, 147.171),
    ("Tunbridge", -42.135, 147.432),
    ("Brighton", -42.698, 147.251),
    ("Lilydale", -41.250, 147.218),
    ("Exeter", -41.300, 146.951),
)
TRADES = (
    "Basket frame maker", "Linen spool winder", "Canal gate fitter",
    "Copper kettle finisher", "Seed packet folder", "Rope mat plaiter",
    "Wool bale stitcher", "Window latch filer", "Clay tile sorter",
    "Orchard ladder maker", "Sail patch cutter", "Millstone dresser",
    "Cooper's hoop shaper", "Wooden comb carver", "Net float turner",
    "Paper mould repairer", "Wax seal caster", "Harness buckle polisher",
    "Spindle oil preparer", "Reed screen weaver", "Cart axle greaser",
    "Slate edge trimmer", "Wicker crate builder", "Flax bundle grader",
    "Brick mould cleaner", "Bellows leather cutter", "Tallow wick braider",
    "Dye vat stirrer", "Leather offcut sorter", "Canvas roll measurer",
    "Hearth tile setter", "Quarry wedge smith", "Cask bung cutter",
    "Ferry rope keeper", "Timber tally clerk", "Grain scoop carver",
    "Garden sieve maker", "Boot last turner", "Tin lantern puncher",
    "Roof peg splitter", "Sack cord spinner", "Salt pan raker",
    "Packing straw binder",
)
CASE_TEXT = (
    "Synthetic case: moved a numbered crate without a docket",
    "Synthetic case: failed to return the workshop measuring cord",
    "Synthetic case: left a storehouse shutter unfastened",
    "Synthetic case: exchanged two assigned wheelbarrows",
    "Synthetic case: missed the afternoon equipment count",
    "Synthetic case: entered the orchard through a closed gate",
    "Synthetic case: withheld a borrowed pruning hook",
    "Synthetic case: altered the chalk tally on a timber stack",
    "Synthetic case: carried a bucket beyond the work boundary",
    "Synthetic case: delayed handing over the stable key",
    "Synthetic case: removed a marker from a surveyed path",
    "Synthetic case: neglected to cover the grain measure",
    "Synthetic case: placed a handcart across the yard entrance",
    "Synthetic case: used the reserve coil of packing rope",
    "Synthetic case: disputed the issued wool allocation",
    "Synthetic case: returned an incomplete set of tool pegs",
    "Synthetic case: left the kiln ledger in the drying shed",
    "Synthetic case: rang the work bell before the appointed hour",
    "Synthetic case: concealed a broken lantern pane",
)
TRIAL_TEXT = (
    "Invented charge: taking a crate of blue sealing wax",
    "Invented charge: removing six brass window catches",
    "Invented charge: concealing a bundle of dyed sailcloth",
    "Invented charge: selling a borrowed orchard ladder",
    "Invented charge: taking a numbered mill gear",
    "Invented charge: altering a ferry token register",
    "Invented charge: removing a coil of bell rope",
    "Invented charge: taking a painted market awning",
    "Invented charge: withholding a cooper's tool chest",
    "Invented charge: exchanging stamped wool bales",
    "Invented charge: removing a copper weather vane",
    "Invented charge: taking a box of carved draughts pieces",
    "Invented charge: concealing a roll of silver ribbon",
    "Invented charge: carrying off a seed merchant's scales",
    "Invented charge: removing a clockmaker's spring stock",
    "Invented charge: taking a pair of enamel signboards",
    "Invented charge: withholding a consignment of lamp wicks",
    "Invented charge: replacing a stamped cargo docket",
    "Invented charge: taking a basket of turned wooden cups",
    "Invented charge: removing a set of stone carving chisels",
    "Invented charge: concealing a parcel of bookbinding leather",
    "Invented charge: taking a crate of glazed ink pots",
    "Invented charge: withholding a bundle of linen aprons",
    "Invented charge: removing a shopkeeper's rain canopy",
    "Invented charge: exchanging two marked flour sacks",
)


def formatted(day: date) -> str:
    return f"{day.day} {MONTHS[day.month - 1]} {day.year}"


def name(index: int) -> str:
    return f"{GIVEN[index % len(GIVEN)]} {FAMILY[index // len(GIVEN)]}"


def generate() -> dict[str, list[dict]]:
    rng = random.Random(SEED)
    tables = {table: [] for table in HEADERS}
    # These are arbitrary fictional northern-hemisphere locations. No real
    # foreign town or person's coordinates are copied into these fixtures.
    places = [
        {
            "town": f"{('Vell', 'Zer', 'Orr', 'Nuv', 'Kel', 'Yar', 'Pev')[i % 7]}"
                    f"{('avon', 'esset', 'indle', 'orren', 'uvia', 'erith')[i // 7]}",
            "county": f"{('Thimble', 'Lantern', 'Wisp', 'Parchment', 'Dapple', 'Velvet')[i // 7]} Shire",
            "country": COUNTRIES[i % 4],
            "lat": f"{47.25 + (i // 7) * 0.63:.4f}",
            "lon": f"{-13.75 + (i % 7) * 0.71:.4f}",
        }
        for i in range(42)
    ]
    for i in range(200):
        origin = places[i % len(places)]
        tables["people"].append({
            "person_id": f"dm{i + 1:04d}", "name": name(i),
            "gender": "female" if i % 4 == 0 else "male",
            "birth_year": 1785 + rng.randrange(30),
            "birth_place": origin["town"], "birth_country": origin["country"],
            "trade": TRADES[i % len(TRADES)],
            "religion": ("Anglican", "Catholic", "Presbyterian", "Methodist", "Quaker", "Jewish")[i % 6],
            "literacy": ("Read and write", "Read", "None")[i % 3],
        })

    for i in range(20):
        town = TOWNS[i][0]
        prior = i < 14
        tables["officials"].append({
            "official_id": f"of{i + 1:02d}", "name": name(200 + i),
            "position": ("Police Magistrate", "Stipendiary Magistrate", "Justice of the Peace", "Assistant Magistrate", "Visiting Magistrate")[i % 5],
            "jurisdiction": f"Tasmanian circuit; based at {town}",
            "appointed_date": formatted(date(1830, 2, 1) + timedelta(days=i * 37)),
            "birth_year": 1780 + i, "birth_place": places[i]["town"],
            "prior_place": places[(i + 11) % 42]["town"] if prior else "",
            "prior_role": "Fictional district records clerk" if prior else "",
            "prior_from": 1820 + i % 3 if prior else "",
            "prior_to": 1825 + i % 3 if prior else "",
            "arrived_year": 1828 + i % 2, "death_place": town,
            "death_date": formatted(date(1874 + i % 10, 3, i + 1)),
            "source": f"SYNTHETIC-OFFICIAL-{i + 1:03d}; invented biography",
        })

    departures = []
    arrivals = []
    ship_names = (
        "Lantern Petrel", "Velvet Compass", "Copper Firefly", "Dappled Horizon",
        "Thimble Aurora", "Wicker Moonrise", "Amber Cloudlet", "Parchment Gull",
        "Silver Bramble", "Quiet Starling", "Mossy Comet", "Willow Meteor",
    )
    for i in range(12):
        transfer = i >= 9
        departure = date(1850 + i - 9, 2, 7) if transfer else date(1835 + i, 3 + i % 3, 5 + i)
        arrival = departure + timedelta(days=8 + i % 3 if transfer else 104 + i * 3)
        departures.append(departure)
        arrivals.append(arrival)
        start = "Launceston" if transfer else "Vellorin Haven"
        finish = "Hobart Town" if transfer else "Launceston"
        calls = (start, "Fablewater Reach", finish) if transfer else (start, "Glimmer Shoal", "Hobart Town", finish)
        tables["voyages"].append({
            "voyage_id": f"vy{i + 1:02d}", "ship_name": ship_names[i],
            "rig": ("Barque", "Brig", "Ship", "Schooner", "Brigantine")[i % 5],
            "tonnage": 218 + i * 31, "master": name(220 + i),
            "surgeon": name(240 + i) if not transfer else "",
            "departure_port": start, "departure_country": "Van Diemen's Land" if transfer else COUNTRIES[0],
            "departure_date": formatted(departure), "route": "; ".join(calls),
            "arrival_port": finish, "arrival_colony": "Van Diemen's Land",
            "arrival_date": formatted(arrival), "days_at_sea": (arrival - departure).days,
            "embarked_male": 0, "embarked_female": 0, "deaths": 0,
        })

    # Every person has a primary journey. The first fifteen have a later
    # Tasmanian coastal transfer, always from their primary arrival port.
    final_arrivals = {}
    for i, person in enumerate(tables["people"]):
        primary = i % 9
        selected = [primary] + ([9 + i % 3] if i < 15 else [])
        for v in selected:
            voyage = tables["voyages"][v]
            gender_field = f"embarked_{person['gender']}"
            voyage[gender_field] += 1
            tables["journeys"].append({
                "person_id": person["person_id"], "voyage_id": voyage["voyage_id"],
                "embarkation_date": voyage["departure_date"],
                "arrival_date": voyage["arrival_date"],
                # The later journeys are within Tasmania, not between colonies.
                "intercolonial": "No",
            })
        final_arrivals[person["person_id"]] = arrivals[selected[-1]]
        origin = places[i % len(places)]
        tables["trials"].append({
            "person_id": person["person_id"], "trial_place": origin["town"],
            "trial_county": origin["county"], "trial_country": origin["country"],
            "lat": origin["lat"], "lon": origin["lon"],
            "trial_date": formatted(departures[primary] - timedelta(days=120 + rng.randrange(240))),
            "offence": TRIAL_TEXT[i % len(TRIAL_TEXT)],
            "sentence": ("7 years", "10 years", "14 years", "Life")[i % 4],
        })

    case_counts = [2] * 200
    for _ in range(1160):
        case_counts[rng.randrange(200)] += 1
    case_number = 0
    for i, person in enumerate(tables["people"]):
        # All case dates follow every journey, including the latest transfer.
        start = max(final_arrivals[person["person_id"]] + timedelta(days=45), date(1853, 1, 1))
        days = sorted(rng.sample(range(60, 16 * 365), case_counts[i]))
        for j, offset in enumerate(days):
            case_number += 1
            day = start + timedelta(days=offset)
            town_index = (i + j * 3) % len(TOWNS)
            town, lat, lon = TOWNS[town_index]
            # Six invented sites per district retain varied map marks. Their
            # coordinates are illustrative offsets, not surveyed locations.
            site = j % 6
            place = f"{town} - {('Thimble Yard', 'Lantern Store', 'Wicker Lodge', 'Dapple Mill', 'Fable Depot', 'Velvet Station')[site]}"
            missing = case_number in (300, 600, 900, 1200, 1500)
            tables["offences"].append({
                "person_id": person["person_id"], "person_name": person["name"],
                "date": str(day.year) if case_number <= 40 else formatted(day),
                "place": "" if missing else place, "district": town,
                "official": tables["officials"][(town_index + j) % 20]["name"],
                "lat": "" if missing else f"{lat + site * 0.002:.6f}",
                "lon": "" if missing else f"{lon - site * 0.002:.6f}",
                "description": CASE_TEXT[(i + j) % len(CASE_TEXT)],
                "source": f"SYNTHETIC-CASE-{case_number:05d}; invented register",
            })
    return tables


def main() -> None:
    DESTINATION.mkdir(parents=True, exist_ok=True)
    for table, rows in generate().items():
        with (DESTINATION / f"{table}.csv").open("w", encoding="utf-8", newline="") as handle:
            writer = csv.DictWriter(handle, fieldnames=HEADERS[table].split(","), lineterminator="\n")
            writer.writeheader()
            writer.writerows(rows)
        print(f"{table}.csv: {len(rows)} synthetic rows")


if __name__ == "__main__":
    main()
