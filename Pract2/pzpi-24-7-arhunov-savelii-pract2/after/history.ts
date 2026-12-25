class Station {
  name: string;

  constructor(name: string) {
    this.name = name;
  }
}

class History {
  #items: object[] = [];

  add(station: Station) {
    this.#items.push(station);
  }

  last(): Station | undefined {
    return this.#items.at(-1) as Station | undefined;
  }
}

export function lastStationName(names: string[]) {
  const history = new History();
  for (const name of names) history.add(new Station(name));
  const station = history.last();
  return station?.name;
}
