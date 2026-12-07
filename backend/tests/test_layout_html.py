"""Tests for the layout directives that give a sheet pages and per-option boxes."""
import os
import re

import pytest

from backend.services.characters.layout_html import (
    ALLOWED_TAGS,
    DIRECTIVE_TAGS,
    LayoutHtmlError,
    parse_layout_html,
)


class TestPagesAndOptions:
    """Tabs for a multi-page sheet, and a checkbox per multiselect option."""

    def test_tabs_parse_with_their_titles(self):
        ast = parse_layout_html(
            '<g-tabs><g-tab title="Character"><p>one</p></g-tab>'
            '<g-tab title="Spells"><p>two</p></g-tab></g-tabs>'
        )
        tabs = ast[0]
        assert tabs["tag"] == "g-tabs"
        assert [child["attrs"]["title"] for child in tabs["children"]] == ["Character", "Spells"]

    def test_a_tab_may_carry_a_condition(self):
        ast = parse_layout_html('<g-tabs><g-tab title="Spells" visible_if="is_caster"></g-tab></g-tabs>')
        assert ast[0]["children"][0]["attrs"]["visible_if"] == "is_caster"

    def test_a_tab_may_take_its_title_from_a_field(self):
        ast = parse_layout_html(
            '<g-tabs><g-tab title="Squire" title_from="squire_name"></g-tab></g-tabs>'
        )
        assert ast[0]["children"][0]["attrs"] == {"title": "Squire", "title_from": "squire_name"}

    def test_an_option_parses(self):
        ast = parse_layout_html('<g-option field="skill_profs" value="Athletics" label="Athletics" />')
        assert ast[0]["attrs"] == {
            "field": "skill_profs",
            "value": "Athletics",
            "label": "Athletics",
        }

    @pytest.mark.parametrize(
        "html",
        [
            '<g-tabs onclick="x()"></g-tabs>',
            '<g-tab title="A" onmouseover="x()"></g-tab>',
            '<g-option field="a" value="b" onchange="x()" />',
            '<g-option field="a" value="b" style="color:red" />',
        ],
    )
    def test_they_take_no_handlers_or_styles(self, html):
        with pytest.raises(LayoutHtmlError):
            parse_layout_html(html)


class TestBrowserAllowlistMatches:
    """The browser's tag lists must mirror the server's, both ways.

    They drifted once: `details` and `summary` were allowed here but not in the
    renderer, so every collapsible section was silently unwrapped - drawn open,
    with no box and no way to fold it. The server check passed, so nothing
    failed until someone looked at a sheet.
    """

    RENDERER = os.path.join(
        os.path.dirname(__file__), "..", "..", "frontend", "src",
        "components", "characters", "LayoutRenderer.tsx",
    )

    def _js_set(self, name: str) -> set[str]:
        with open(self.RENDERER, encoding="utf-8") as handle:
            source = handle.read()
        match = re.search(rf"const {name} = new Set\(\[(.*?)\]\)", source, re.S)
        assert match, f"{name} not found in LayoutRenderer.tsx"
        # Strip comments before collecting the quoted tag names.
        body = re.sub(r"//[^\n]*", "", match.group(1))
        return set(re.findall(r"'([a-z0-9-]+)'", body))

    def test_structural_tags_match(self):
        assert self._js_set("ALLOWED_TAGS") == set(ALLOWED_TAGS)

    def test_directives_match(self):
        assert self._js_set("DIRECTIVES") == set(DIRECTIVE_TAGS)


class TestTiersAndPips:
    def test_a_tier_parses_with_its_ladder_and_labels(self):
        ast = parse_layout_html(
            '<g-tier value="Stealth" fields="skill_profs skill_expertise" '
            'labels="—|Prof|Exp" titles="None|Proficient|Expertise" label="Stealth" />'
        )
        assert ast[0]["attrs"]["fields"] == "skill_profs skill_expertise"

    def test_pips_parse(self):
        ast = parse_layout_html('<g-pips count="slots_1_total" value="slots_1_used" label="Slot" />')
        assert ast[0]["tag"] == "g-pips"

    def test_a_row_check_parses(self):
        ast = parse_layout_html(
            '<g-check field="equipment" per="equipped" '
            "where=\"row.category == 'Shield'\" label=\"Shield equipped\" />"
        )
        assert ast[0]["attrs"] == {
            "field": "equipment",
            "per": "equipped",
            "where": "row.category == 'Shield'",
            "label": "Shield equipped",
        }

    def test_a_repeat_may_pick_its_rows(self):
        ast = parse_layout_html(
            '<g-repeat over="magic_items" where="row.equipped &amp;&amp; row.attack_bonus">'
            '<g-value formula="signed(proficiency + row.attack_bonus)" /></g-repeat>'
        )
        assert ast[0]["attrs"]["where"] == "row.equipped && row.attack_bonus"
        assert ast[0]["children"][0]["attrs"]["formula"] == "signed(proficiency + row.attack_bonus)"

    def test_a_value_may_be_drawn_as_markdown_in_a_row_that_opens(self):
        ast = parse_layout_html(
            '<g-repeat over="spells"><details><summary><g-value formula="row.name" /></summary>'
            '<g-value formula="row.description" markdown /></details></g-repeat>'
        )
        value = ast[0]["children"][0]["children"][1]
        assert value["tag"] == "g-value"
        assert value["attrs"] == {"formula": "row.description", "markdown": ""}

    def test_pips_per_row_parse(self):
        ast = parse_layout_html('<g-pips formula="row.uses" per="used" label="Uses" />')
        assert ast[0]["attrs"] == {"formula": "row.uses", "per": "used", "label": "Uses"}

    def test_an_order_parses(self):
        ast = parse_layout_html(
            '<g-order field="attack_order">'
            '<g-repeat over="equipment"><div class="atk">x</div></g-repeat>'
            '<g-order-item key="spell" visible_if="is_caster"><div>Spell</div></g-order-item>'
            "</g-order>"
        )
        assert ast[0]["tag"] == "g-order"
        assert ast[0]["attrs"] == {"field": "attack_order"}
        assert ast[0]["children"][1]["attrs"] == {"key": "spell", "visible_if": "is_caster"}

    @pytest.mark.parametrize(
        "html",
        [
            '<g-tier value="a" onchange="x()" />',
            '<g-pips count="3" onclick="x()" />',
            '<g-check field="a" per="b" onchange="x()" />',
            '<g-check field="a" per="b" style="color:red" />',
            '<g-order field="a" ondrop="x()"></g-order>',
            '<g-order field="a" draggable="true"></g-order>',
            '<g-order-item key="a" onclick="x()"></g-order-item>',
        ],
    )
    def test_they_take_no_handlers(self, html):
        with pytest.raises(LayoutHtmlError):
            parse_layout_html(html)


class TestValueMarkdown:
    def test_a_value_may_be_drawn_as_markdown(self):
        ast = parse_layout_html('<g-value name="description" markdown />')
        assert ast[0]["attrs"] == {"name": "description", "markdown": ""}

    def test_it_takes_no_handlers(self):
        with pytest.raises(LayoutHtmlError):
            parse_layout_html('<g-value name="description" markdown onclick="x()" />')
