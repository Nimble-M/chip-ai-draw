"""Check clocked logic from the actual pin-to-pin wiring of both saved examples."""
from functools import cache
from pathlib import Path
import json
import random
import xml.etree.ElementTree as ET


def check(drawing, bits, parents):
    root = ET.parse(drawing).find(".//mxGraphModel/root")
    cells = {}
    for value in root:
        cell = value if value.tag == "mxCell" else value.find("mxCell")
        cells[value.get("id") or cell.get("id")] = (value, cell)
    stages = sorted((key for key, (value, _) in cells.items()
                     if value.get("chipKind") == "module"), key=lambda key: cells[key][0].get("label"))
    assert len(stages) == len(parents)
    pins, inputs, drivers, registers = {}, {}, {}, {}
    for key, (value, cell) in cells.items():
        if value.get("chipKind") == "pin":
            pins[cell.get("parent"), value.get("chipPin")] = key
        if cell.get("edge") == "1":
            target = cell.get("target")
            assert target not in drivers, ("multiple drivers", target)
            drivers[target] = cell.get("source")
        if value.get("chipKind") == "device" and json.loads(value.get("chipConfig"))["type"] == "DFF":
            registers[cell.get("parent")] = key
    assert len(registers) == len(stages)
    mask = (1 << bits) - 1
    state = {device: 0 for device in registers.values()}
    reference = [0] * len(stages)
    rand = random.Random(2301)
    cycles = 4 ** len(stages)
    for cycle in range(cycles):
        controls = []
        sample = rand.getrandbits(bits)
        for i, stage in enumerate(stages):
            en, masked = (cycle >> (2*i)) & 1, (cycle >> (2*i+1)) & 1
            controls.append(en and not masked)
            inputs[pins[stage, "wr_en"]] = en
            inputs[pins[stage, "mask_n"]] = masked
            if parents[i] is None:
                inputs[pins[stage, "wr_data"]] = sample

        @cache
        def read(pin):
            if pin in drivers:
                return read(drivers[pin])
            if pin in inputs:
                return inputs[pin]
            term, cell = cells[pin]
            device = cell.get("parent")
            config = json.loads(cells[device][0].get("chipConfig"))
            kind = config["type"]
            if kind == "DFF":
                assert term.get("chipPin") == "q"
                return state[device]
            if kind == "NOT":
                return (~read(pins[device, "in1"])) & ((1 << config["bits"]) - 1)
            if kind == "AND":
                return read(pins[device, "in1"]) & read(pins[device, "in2"])
            assert kind == "MUX"
            return read(pins[device, "d1" if read(pins[device, "s0"]) else "d0"])

        following = {}
        for stage in stages:
            reg = registers[stage]
            assert drivers[pins[reg, "clk"]] == pins[stage, "clk"]
            following[reg] = read(pins[reg, "d"]) & mask
        reference = [(sample if parent is None else reference[parent]) if controls[i] else reference[i]
                     for i, parent in enumerate(parents)]
        state = following
        read.cache_clear()
        observed = [read(pins[stage, "rd_data"]) for stage in stages]
        assert observed == reference, (drawing.name, cycle, observed, reference)
    return {"file": drawing.name, "bits": bits, "risingEdges": cycles,
            "distinctEnableMaskCombinations": cycles, "passed": True}


if __name__ == "__main__":
    examples = Path(__file__).resolve().parents[1] / "examples/chip/verified"
    print(json.dumps([
        check(examples / "masked-write-16bit-pipeline.drawio", 16, [None, 0, 1]),
        check(examples / "masked-write-32bit-branch.drawio", 32, [None, 0, 1, 0]),
    ], indent=2))
