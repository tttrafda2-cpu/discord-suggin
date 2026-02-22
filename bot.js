require('dotenv').config(); // تحميل المتغيرات من .env
const {
  Client,
  GatewayIntentBits,
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  SlashCommandBuilder,
  REST,
  Routes,
  Events,
  AttachmentBuilder
} = require('discord.js');
const fs = require('fs');
const fetch = require('node-fetch');

const CONFIG_FILE = './bot_config.json';
const BANNER_FILE = './banner.png';

// تحميل الإعدادات
let config = { suggestionChannelId: null, suggestionCounter: 0, bannerPath: null };
try {
  if (fs.existsSync(CONFIG_FILE)) {
    config = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
  }
} catch { console.log('لا يمكن تحميل الإعدادات'); }

let suggestionChannelId = config.suggestionChannelId;
let suggestionCounter = config.suggestionCounter;
let bannerPath = config.bannerPath;

const votes = new Map();

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent
  ]
});

// استدعاء المتغيرات من .env
const TOKEN = process.env.DISCORD_TOKEN;
const CLIENT_ID = process.env.CLIENT_ID;
const GUILD_ID = process.env.GUILD_ID;

function saveConfig() {
  config = { suggestionChannelId, suggestionCounter, bannerPath };
  fs.writeFileSync(CONFIG_FILE, JSON.stringify(config, null, 2));
}

// تسجيل أوامر السلاش
async function registerCommands() {
  try {
    const commands = [
      new SlashCommandBuilder()
        .setName("setup-suggestions")
        .setDescription("إعداد نظام الاقتراحات")
        .addChannelOption(option =>
          option.setName("channel")
            .setDescription("اختر روم الاقتراحات")
            .setRequired(true)
        ),
      new SlashCommandBuilder()
        .setName("set-banner")
        .setDescription("تعيين صورة خلفية للاقتراحات")
        .addAttachmentOption(option =>
          option.setName("image")
            .setDescription("صورة الخلفية")
            .setRequired(true)
        ),
      new SlashCommandBuilder()
        .setName("remove-banner")
        .setDescription("إزالة صورة الخلفية"),
      new SlashCommandBuilder()
        .setName("suggest")
        .setDescription("إرسال اقتراح (بدون الحاجة للكتابة في الروم)")
        .addStringOption(option =>
          option.setName("suggestion")
            .setDescription("نص الاقتراح")
            .setRequired(true)
        )
    ];

    const rest = new REST({ version: "10" }).setToken(TOKEN);
    await rest.put(
      Routes.applicationGuildCommands(CLIENT_ID, GUILD_ID),
      { body: commands.map(cmd => cmd.toJSON()) }
    );

    console.log("✅ تم تسجيل الأوامر");
  } catch (error) {
    console.error('خطأ في تسجيل الأوامر:', error);
  }
}

// دالة إنشاء شريط التقدم
function createProgressBar(up, down) {
  const total = up + down;
  if (total === 0) return "⚪ لا توجد أصوات بعد";
  const upBlocks = Math.round((up / total) * 10);
  const downBlocks = 10 - upBlocks;
  return "🟩".repeat(upBlocks) + "🟥".repeat(downBlocks) + ` (${up}% - ${down}%)`;
}

// دالة إنشاء اقتراح
async function createSuggestion(user, content, channel) {
  suggestionCounter++;
  const suggestionId = suggestionCounter.toString().padStart(4, "0");
  saveConfig();

  const files = [];
  if (bannerPath && fs.existsSync(bannerPath)) files.push(new AttachmentBuilder(bannerPath).setName('banner.png'));

  const embed = new EmbedBuilder()
    .setColor("#2B2D31")
    .setTitle(`📝 اقتراح #${suggestionId}`)
    .setDescription(content)
    .setAuthor({ name: user.tag, iconURL: user.displayAvatarURL({ dynamic: true }) })
    .addFields(
      { name: "✅ موافق", value: "0 (0%)", inline: true },
      { name: "❌ رافض", value: "0 (0%)", inline: true },
      { name: "📊 التقدم", value: "⚪ لا توجد أصوات بعد", inline: false },
      { name: "📅 التاريخ", value: `<t:${Math.floor(Date.now() / 1000)}:F>`, inline: true },
      { name: "👤 بواسطة", value: user.toString(), inline: true }
    )
    .setFooter({ text: `Suggestion System | ID: ${user.id}`, iconURL: channel.guild.iconURL({ dynamic: true }) })
    .setTimestamp();

  if (bannerPath && fs.existsSync(bannerPath)) embed.setImage('attachment://banner.png');
  embed.setThumbnail(user.displayAvatarURL({ dynamic: true, size: 128 }));

  const row = new ActionRowBuilder()
    .addComponents(
      new ButtonBuilder().setCustomId("vote_up").setLabel("موافق").setStyle(ButtonStyle.Success).setEmoji("✅"),
      new ButtonBuilder().setCustomId("vote_down").setLabel("رافض").setStyle(ButtonStyle.Danger).setEmoji("❌"),
      new ButtonBuilder().setCustomId("vote_reset").setLabel("إلغاء").setStyle(ButtonStyle.Secondary).setEmoji("🔄")
    );

  const sent = await channel.send({ embeds: [embed], components: [row], files: files.length ? files : undefined });

  votes.set(sent.id, { up: new Set(), down: new Set(), authorId: user.id });

  try {
    await user.send({ content: `✅ تم استلام اقتراحك #${suggestionId}\n🔗 ${sent.url}` });
  } catch {}
}

// معالجة التفاعلات
client.on(Events.InteractionCreate, async interaction => {
  try {
    if (interaction.isChatInputCommand()) {
      await interaction.deferReply({ ephemeral: true });

      if (interaction.commandName === "setup-suggestions") {
        const channel = interaction.options.getChannel("channel");
        if (channel.type !== 0) return interaction.editReply("❌ الرجاء اختيار روم نصي");
        suggestionChannelId = channel.id;
        saveConfig();
        await interaction.editReply(`✅ تم إعداد نظام الاقتراحات في ${channel}`);
      }

      if (interaction.commandName === "set-banner") {
        const attachment = interaction.options.getAttachment("image");
        if (!attachment.contentType?.startsWith('image/')) return interaction.editReply("❌ الرجاء رفع صورة صالحة");
        if (attachment.size > 10 * 1024 * 1024) return interaction.editReply("❌ الصورة كبيرة جداً (الحد الأقصى 10MB)");

        const response = await fetch(attachment.url);
        const buffer = await response.buffer();
        fs.writeFileSync(BANNER_FILE, buffer);
        bannerPath = BANNER_FILE;
        saveConfig();
        await interaction.editReply("✅ تم تعيين صورة الخلفية بنجاح");
      }

      if (interaction.commandName === "remove-banner") {
        if (fs.existsSync(BANNER_FILE)) fs.unlinkSync(BANNER_FILE);
        bannerPath = null;
        saveConfig();
        await interaction.editReply("✅ تم إزالة صورة الخلفية");
      }

      if (interaction.commandName === "suggest") {
        if (!suggestionChannelId) return interaction.editReply("❌ لم يتم إعداد نظام الاقتراحات بعد");
        const suggestion = interaction.options.getString("suggestion");
        const channel = await client.channels.fetch(suggestionChannelId);
        if (!channel) return interaction.editReply("❌ روم الاقتراحات غير موجود");
        await createSuggestion(interaction.user, suggestion, channel);
        await interaction.editReply("✅ تم إرسال اقتراحك بنجاح");
      }
    }

    if (interaction.isButton()) {
      await interaction.deferReply({ ephemeral: true });
      const data = votes.get(interaction.message.id);
      if (!data) return interaction.editReply("❌ هذا الاقتراح غير موجود");
      const userId = interaction.user.id;
      if (userId === data.authorId) return interaction.editReply("❌ لا يمكنك التصويت على اقتراحك");

      if (interaction.customId === "vote_up") {
        if (data.up.has(userId)) return interaction.editReply("أنت مصوت بالفعل ✅");
        data.down.delete(userId);
        data.up.add(userId);
      }

      if (interaction.customId === "vote_down") {
        if (data.down.has(userId)) return interaction.editReply("أنت مصوت بالفعل ❌");
        data.up.delete(userId);
        data.down.add(userId);
      }

      if (interaction.customId === "vote_reset") {
        data.up.delete(userId);
        data.down.delete(userId);
        return interaction.editReply("تم إلغاء صوتك");
      }

      const embed = EmbedBuilder.from(interaction.message.embeds[0]);
      const total = data.up.size + data.down.size;
      const upPercent = total ? Math.round((data.up.size / total) * 100) : 0;
      const downPercent = total ? Math.round((data.down.size / total) * 100) : 0;
      embed.spliceFields(0, 3,
        { name: "✅ موافق", value: `${data.up.size} (${upPercent}%)`, inline: true },
        { name: "❌ رافض", value: `${data.down.size} (${downPercent}%)`, inline: true },
        { name: "📊 التقدم", value: createProgressBar(upPercent, downPercent), inline: false }
      );

      await interaction.message.edit({ embeds: [embed] });
      await interaction.editReply("✅ تم تسجيل صوتك");
    }
  } catch (error) {
    console.error('خطأ:', error);
    try { if (interaction.deferred) await interaction.editReply("❌ حدث خطأ"); } catch {}
  }
});

// مراقبة الرسائل العادية
client.on(Events.MessageCreate, async message => {
  if (!suggestionChannelId) return;
  if (message.author.bot) return;
  if (message.channel.id !== suggestionChannelId) return;
  if (!message.content) return;

  await message.delete().catch(() => {});
  await createSuggestion(message.author, message.content, message.channel);
});

client.once(Events.ClientReady, async () => {
  console.log(`✅ ${client.user.tag} متصل`);
  await registerCommands();
  client.user.setActivity('الاقتراحات | /suggest', { type: 3 });
  console.log('📊 الإعدادات:');
  console.log(`- الروم: ${suggestionChannelId ? '✅' : '❌'}`);
  console.log(`- البانر: ${bannerPath && fs.existsSync(bannerPath) ? '✅' : '❌'}`);
  console.log(`- الاقتراحات: ${suggestionCounter}`);
});

process.on('unhandledRejection', console.error);
client.login(TOKEN);